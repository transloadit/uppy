import { inspect, stripVTControlCharacters, styleText } from 'node:util'

type Colors = Parameters<typeof styleText>[0]
type LogLevel = 'error' | 'info' | 'warn' | 'debug'

/**
 * Longest log line we will write. An error that quotes attacker-controlled
 * data (e.g. a WebDAV XML parse error naming a multi-megabyte entity) could
 * otherwise write unbounded output to the log.
 */
export const MAX_LOG_MESSAGE_LENGTH = 10_000

/**
 * Render an Error as stack (or name+message) plus a few safe own fields and
 * its cause chain. Never util.inspect the whole object: got's errors carry the
 * request options, which hold the Authorization header and uploadHeaders.
 */
function formatError(err: Error, depth = 0): string {
  let out = stripIncompleteTitles(err.stack ?? `${err.name}: ${err.message}`)
  const code = (err as { code?: unknown }).code
  if (typeof code === 'string') out += ` {code: ${stripIncompleteTitles(code)}}`
  const statusCode = (err as { statusCode?: unknown }).statusCode
  if (typeof statusCode === 'number') out += ` {statusCode: ${statusCode}}`
  const { cause } = err
  if (cause != null && depth < 5) {
    out +=
      cause instanceof Error
        ? `\n  [cause]: ${formatError(cause, depth + 1)}`
        : `\n  [cause]: ${stripIncompleteTitles(inspect(cause, { depth: 1 }))}`
  }
  return out
}

// Keep indices in UTF-16 code units even when uppercasing expands a character.
function foldCase(text: string): string[] {
  return text.split('').map((unit) => unit.toUpperCase())
}

// Use a KMP failure table for both overlapping matches and a partial value
// at the input limit. No match can span more than the bounded input.
function makeMaskable(value: string) {
  const pattern = foldCase(value.slice(0, MAX_LOG_MESSAGE_LENGTH))
  const fallback = new Uint16Array(pattern.length)
  function advance(matched: number, unit: string): number {
    while (matched && pattern[matched] !== unit)
      matched = fallback[matched - 1]!
    return pattern[matched] === unit ? matched + 1 : matched
  }
  for (let i = 1; i < pattern.length; i++) {
    fallback[i] = advance(fallback[i - 1]!, pattern[i]!)
  }
  return (text: string[], ends: Uint16Array): number => {
    let matched = 0
    for (let i = 0; i < text.length; i++) {
      matched = advance(matched, text[i]!)
      if (matched === value.length) {
        const start = i + 1 - matched
        ends[start] = Math.max(ends[start]!, i + 1)
        matched = fallback[matched - 1]!
      }
    }
    return matched
  }
}

let valuesToMask: ReturnType<typeof makeMaskable>[] = []

/** Configure the values to mask once, at startup. */
export function setMaskables(maskables: readonly string[]): void {
  valuesToMask = maskables.filter(Boolean).map(makeMaskable)
}

function maskMessage(msg: string, clipped: boolean): string {
  if (!valuesToMask.length) return msg
  // Mark spans in the original text so one replacement never hides another
  // match. Only withhold an unfinished suffix if the input was cut.
  const text = foldCase(msg)
  const ends = new Uint16Array(text.length)
  let partial = 0
  for (const mark of valuesToMask) partial = Math.max(partial, mark(text, ends))
  const limit = clipped ? text.length - partial : text.length
  let out = ''
  let next = 0
  for (let i = 0; i < limit; i++) {
    const end = ends[i]!
    if (!end) continue
    if (i >= next) out += `${msg.slice(next, i)}******`
    next = Math.max(next, end)
  }
  return out + msg.slice(next, limit)
}

// An unfinished OSC string makes the terminal matcher look for its end
// from every opener. Drop it once, including any title or link cut in half.
function beforeIncompleteOSC(input: string): string {
  if (!input.includes('\x1b]')) return input
  const lastEnd = Math.max(
    input.lastIndexOf('\x07'),
    input.lastIndexOf('\x1b\\'),
    input.lastIndexOf('\x9c'),
  )
  const open = input.indexOf('\x1b]', lastEnd + 1)
  return open === -1 ? input : input.slice(0, open)
}

// An unfinished title belongs to the field that supplied it. Keep later
// stack frames and fields, even when the title spans the input limit.
function stripIncompleteTitles(value: string, keepFinal = false): string {
  const head = value.slice(0, MAX_LOG_MESSAGE_LENGTH)
  if (!head.includes('\x1b')) return value
  const text = head.replaceAll('\r', '')
  const prefix = beforeIncompleteOSC(text)
  if (prefix === text) return value
  // Leave a final unfinished title for the clipping and masking step.
  const tail = text.slice(prefix.length)
  const visible =
    prefix +
    // biome-ignore lint/suspicious/noControlCharactersInRegex: ESC ] starts a terminal title.
    tail.replace(/\x1b\][^\n\u2028\u2029]*/gu, (title, offset: number) =>
      keepFinal && offset + title.length === tail.length ? title : '',
    )
  if (head.length === value.length) return visible
  // Only an error field can reach here. Recover stack frames from a bounded
  // suffix without scanning the rest of a long title.
  const end = value.slice(
    Math.max(head.length, value.length - MAX_LOG_MESSAGE_LENGTH),
  )
  const frame = end.indexOf('\n    at ')
  const message = maskMessage(stripVTControlCharacters(visible), true)
  return `${message}… [truncated]${frame < 0 ? '' : end.slice(frame)}`
}

/**
 * Keep logged data from driving the terminal: drop its escape sequences
 * (colour codes, which could hide the records that follow, or OSC 52, which
 * writes the clipboard) and show any other control characters escaped (tabs
 * aside). The logger's own colours are applied outside this.
 */
function escapeControls(text: string): string {
  return text.replace(
    /[^\P{Cc}\t]/gu,
    (character) =>
      `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`,
  )
}

/** Records one message may take, on top of its MAX_LOG_MESSAGE_LENGTH characters. */
const MAX_LOG_LINES = 200

let processName = 'companion'

export function setProcessName(newProcessName: string): void {
  processName = newProcessName
}

/**
 * Logs a message.
 *
 * @param params.arg - The message or error to log.
 * @param params.tag - A tag to easily search for this message.
 * @param params.level - Log level.
 * @param params.traceId - A unique id to correlate logs tied to a request.
 * @param params.color - Format(s) that can be passed to `util.styleText`.
 */
function log(params: {
  arg: unknown
  tag?: string
  level: LogLevel
  traceId?: string
  color?: Colors
}): void {
  try {
    writeLog(params)
  } catch {
    // Formatting a value or writing to the output can itself fail. Never
    // replace the original error or retry with the unmasked message.
  }
}

function writeLog(params: Parameters<typeof log>[0]): void {
  const { arg, level } = params
  const tag = params.tag ?? ''
  const traceId = params.traceId ?? ''
  const color = params.color ?? []

  const time = new Date().toISOString()
  const whitespace = tag && traceId ? ' ' : ''

  function msgToString(): string {
    // We don't need to log stack trace on special errors that we ourselves have produced
    // (to reduce log noise).
    if (
      arg instanceof Error &&
      arg.name === 'ProviderApiError' &&
      typeof arg.message === 'string'
    ) {
      return arg.message
    }
    if (typeof arg === 'string') return arg
    if (arg instanceof Error) return formatError(arg)
    return inspect(arg)
  }

  const msgString = msgToString()
  // Bound the input to the terminal escape matcher, including the prefix.
  // Strip before masking so an escape inside a secret cannot split the match.
  const raw = msgString.slice(0, MAX_LOG_MESSAGE_LENGTH)
  const joined = stripIncompleteTitles(raw, true).replaceAll('\r', '')
  // The terminal matcher can leave a partial CSI parameter list as text.
  // Remove it before measuring how much of a split value to withhold.
  const input = beforeIncompleteOSC(joined).replace(
    // biome-ignore lint/suspicious/noControlCharactersInRegex: Match both ESC and CSI introducers.
    /[\x1b\x9b][[\]\x20-\x3f]*$/u,
    '',
  )
  const cut = msgString.length - raw.length + (joined.length - input.length)
  const stripped = stripVTControlCharacters(input)
  const maskedFull = maskMessage(stripped, cut > 0)
  const length = Math.min(MAX_LOG_MESSAGE_LENGTH, maskedFull.length)
  const withheld = Math.max(0, maskedFull.length - length)
  // A raw input count and a masked suffix count need not share a unit.
  const marker =
    cut && maskedFull !== stripped
      ? '… [truncated]'
      : `… [truncated ${cut + withheld} chars]`
  const masked =
    cut || withheld ? maskedFull.slice(0, length) + marker : maskedFull
  const prefixText = `${processName}: ${time} [${level}] ${traceId}${whitespace}${tag}`
  const prefix = styleText(
    color,
    escapeControls(
      stripVTControlCharacters(
        beforeIncompleteOSC(prefixText.slice(0, MAX_LOG_MESSAGE_LENGTH)),
      ),
    ),
  )
  // One record per line, each with the prefix, so that a line break in logged
  // data can't pass for a separate record.
  const lines = masked.split(/[\n\u2028\u2029]/)
  for (const line of lines.slice(0, MAX_LOG_LINES)) {
    console.log(prefix, styleText(color, escapeControls(line)))
  }
  if (lines.length > MAX_LOG_LINES) {
    console.log(
      prefix,
      styleText(color, `… [${lines.length - MAX_LOG_LINES} more lines]`),
    )
  }
}

/**
 * INFO level log.
 */
export function info(msg: unknown, tag?: string, traceId?: string): void {
  log({
    arg: msg,
    level: 'info',
    ...(tag != null && { tag }),
    ...(traceId != null && { traceId }),
  })
}

/**
 * WARN level log.
 */
export function warn(msg: unknown, tag?: string, traceId?: string): void {
  log({
    arg: msg,
    level: 'warn',
    color: ['bold', 'yellow'],
    ...(tag != null && { tag }),
    ...(traceId != null && { traceId }),
  })
}

/**
 * ERROR level log.
 */
export function error(msg: unknown, tag?: string, traceId?: string): void {
  log({
    arg: msg,
    level: 'error',
    color: ['bold', 'red'],
    ...(tag != null && { tag }),
    ...(traceId != null && { traceId }),
  })
}

/**
 * DEBUG level log.
 */
export function debug(msg: unknown, tag?: string, traceId?: string): void {
  if (process.env['NODE_ENV'] !== 'production') {
    log({
      arg: msg,
      level: 'debug',
      color: ['bold', 'blue'],
      ...(tag != null && { tag }),
      ...(traceId != null && { traceId }),
    })
  }
}

const logger = { setMaskables, setProcessName, info, warn, error, debug }
export default logger
