import { beforeAll, describe, expect, test, vi } from 'vitest'

// We don't care about colors in our tests, so force `util.styleText` to disable colors.
process.env['FORCE_COLOR'] = 'false'

import logger, { MAX_LOG_MESSAGE_LENGTH } from '../dist/server/logger.js'

const maskables = ['ToBeMasked1', 'toBeMasked2', 'toBeMasked(And)?Escaped']

/** The logged message; a multi-line one is logged one line per record. */
function captureConsoleLog(log: () => void): string {
  const lines: string[] = []

  // override the default console.log to capture the logged message
  const defaultConsoleLog = console.log

  try {
    console.log = (logPrefix: unknown, message: unknown) => {
      lines.push(String(message))
      defaultConsoleLog(logPrefix, message)
    }
  } finally {
    log()
    // restore the default console.log before using "expect" to avoid weird log behaviors
    console.log = defaultConsoleLog
  }
  if (lines.length === 0) {
    throw new Error('Expected logger to write a console message')
  }
  return lines.join('\n')
}

describe('Test Logger secret mask', () => {
  beforeAll(() => {
    logger.setMaskables(maskables)
  })

  test('masks secret values present in log.info messages', () => {
    const loggedMessage = captureConsoleLog(() => {
      logger.info(
        'this info has ToBeMasked1 and toBeMasked2 and case-insensitive TOBEMasKED2',
      )
    })

    const exptectedMsg =
      'this info has ****** and ****** and case-insensitive ******'

    expect(loggedMessage).toBeTruthy()
    expect(loggedMessage).toBe(exptectedMsg)
  })

  test('masks secret values present in log.warn messages', () => {
    const loggedMessage = captureConsoleLog(() => {
      logger.warn(
        'this warning has ToBeMasked1 and toBeMasked2 and case-insensitive TOBEMasKED2',
      )
    })

    const exptectedMsg =
      'this warning has ****** and ****** and case-insensitive ******'

    expect(loggedMessage).toBeTruthy()
    expect(loggedMessage).toBe(exptectedMsg)
  })

  test('masks secret values present in log.error messages', () => {
    const loggedMessage = captureConsoleLog(() => {
      logger.error(
        new Error(
          'this error has ToBeMasked1 and toBeMasked2 and case-insensitive TOBEMasKED2',
        ),
      )
    })

    const exptectedMsg =
      'Error: this error has ****** and ****** and case-insensitive ******'

    expect(loggedMessage.startsWith(exptectedMsg)).toBeTruthy()
  })

  test('masks secret values present in log.error stack trace', () => {
    const loggedMessage = captureConsoleLog(() => {
      const err = new Error(
        'this error has ToBeMasked1 and toBeMasked2 and case-insensitive TOBEMasKED2',
      )
      logger.error(err, '', '')
    })

    const exptectedMsg =
      'Error: this error has ****** and ****** and case-insensitive ******'

    expect(loggedMessage).toBeTruthy()
    expect(loggedMessage.startsWith(exptectedMsg)).toBe(true)
    expect(loggedMessage.includes('ToBeMasked1')).toBe(false)
    expect(loggedMessage.includes('toBeMasked2')).toBe(false)
    expect(loggedMessage.includes('TOBEMasKED2')).toBe(false)
  })

  test('masks a secret that escape sequences were inserted into', () => {
    const loggedMessage = captureConsoleLog(() => {
      logger.info('leaked ToBe\u001b[0mMasked1')
    })
    expect(loggedMessage).toBe('leaked ******')
  })

  test('escape regex characters from secret values before masking them', () => {
    const loggedMessage = captureConsoleLog(() => {
      logger.warn(
        'this warning has ToBeMasked(And)?Escaped but not toBeMaskedEscaped ',
      )
    })

    const exptectedMsg = 'this warning has ****** but not toBeMaskedEscaped '

    expect(loggedMessage).toBeTruthy()
    expect(loggedMessage).toBe(exptectedMsg)
  })

  test('masks inside object', () => {
    const loggedMessage = captureConsoleLog(() => {
      logger.warn({
        a: 1,
        deep: { secret: 'there is a ToBeMasked1 hiding here' },
      })
    })

    expect(loggedMessage).toBeTruthy()
    expect(
      !maskables.some((maskable) => loggedMessage.includes(maskable)),
    ).toBeTruthy()
  })
})

describe('log message bounds and error formatting', () => {
  /** The [prefix, message] pairs that one log call prints, one per line. */
  function captureRecords(log: () => void): Array<[string, string]> {
    using logged = vi.spyOn(console, 'log').mockImplementation(() => {})
    log()
    return logged.mock.calls.map(([prefix, message]) => [
      String(prefix),
      String(message),
    ])
  }

  test('logs each line of a message as its own record, with the prefix', () => {
    const records = captureRecords(() => {
      logger.info('é\nsecond\r\nthird\u2028fourth', 'tag', 'id')
    })
    expect(records.map(([, message]) => message)).toEqual([
      'é',
      'second',
      'third',
      'fourth',
    ])
    for (const [prefix] of records) expect(prefix).toContain('id tag')
  })

  test('keeps tabs, drops escape sequences and escapes other controls', () => {
    const [record] = captureRecords(() => {
      logger.info(
        'a\tb \u001b[8mhidden \u001b]52;c;eA==\u0007 \u001b[31mred\u001b[0m \u0007 \u0000',
      )
    })
    expect(record?.[1]).toBe('a\tb hidden  red \\u0007 \\u0000')
  })

  test('caps the records one message takes', () => {
    const records = captureRecords(() => {
      logger.info('\n'.repeat(1000))
    })
    expect(records).toHaveLength(201)
    expect(records.at(-1)?.[1]).toBe('… [801 more lines]')
  })

  test('masks a secret split by a carriage return', () => {
    logger.setMaskables(maskables)
    const message = captureConsoleLog(() => {
      logger.info('ToBe\rMasked1')
    })
    expect(message).not.toContain('ToBeMasked1')
  })

  test('escapes controls and line breaks in the tag and request id', () => {
    const records = captureRecords(() => {
      logger.info('message', 'tag\nnext', 'id\u0007')
    })
    expect(records).toHaveLength(1)
    expect(records[0]?.[0]).toContain('id\\u0007 tag\\u000anext')
  })

  test('caps a log line at MAX_LOG_MESSAGE_LENGTH', () => {
    const msg = captureConsoleLog(() => {
      logger.error(new Error('x'.repeat(50_000)))
    })
    expect(msg.length).toBeLessThan(MAX_LOG_MESSAGE_LENGTH + 40)
    expect(msg).toMatch(/\[truncated \d+ chars\]$/)
  })

  test('does not print an error request options', () => {
    const err = Object.assign(new Error('boom'), {
      options: { headers: { authorization: 'Bearer SUPERSECRET' } },
      code: 'ERR_X',
    })
    const msg = captureConsoleLog(() => {
      logger.error(err, '', '')
    })
    expect(msg).not.toContain('SUPERSECRET')
    expect(msg).toContain('ERR_X')
    expect(msg).toContain('Error: boom')
  })

  test('keeps the cause chain', () => {
    const msg = captureConsoleLog(() => {
      logger.error(new Error('outer', { cause: new Error('inner') }))
    })
    expect(msg).toContain('[cause]')
    expect(msg).toContain('Error: inner')
  })
})

describe('logging partial messages', () => {
  test('bounds the input before stripping controls, including the prefix', () => {
    using logged = vi.spyOn(console, 'log').mockImplementation(() => {})
    const controls = '\x1b[0m'.repeat(MAX_LOG_MESSAGE_LENGTH)
    logger.warn(`${controls}tail`, `${controls}tag`, 'i'.repeat(50_000))
    const [prefix, message] = logged.mock.calls[0]!
    expect(message).toContain('[truncated')
    expect(message).not.toContain('tail')
    expect(prefix.length).toBeLessThan(MAX_LOG_MESSAGE_LENGTH + 100)
  })

  test('a secret crossing the input limit stays masked', () => {
    logger.setMaskables(maskables)
    using logged = vi.spyOn(console, 'log').mockImplementation(() => {})
    logger.info(`${'x'.repeat(MAX_LOG_MESSAGE_LENGTH - 8)}ToBeMasked1 extra`)
    expect(logged.mock.calls.flat().join('')).not.toContain('ToBe')
  })

  test('a formatting or output error does not escape the logger', () => {
    using logged = vi.spyOn(console, 'log').mockImplementation(() => {
      throw new Error('unavailable')
    })
    const error = Object.defineProperty(new Error(), 'stack', {
      get() {
        throw new Error('stack unavailable')
      },
    })
    expect(() => logger.error(error)).not.toThrow()
    expect(() => logger.warn('retry')).not.toThrow()
    expect(logged).toHaveBeenCalled()
  })
})

test('drops a partial terminal title before masking a truncated message', () => {
  logger.setMaskables(maskables)
  using logged = vi.spyOn(console, 'log').mockImplementation(() => {})
  const title = `\u001b]0;${'x'.repeat(MAX_LOG_MESSAGE_LENGTH)}\u0007`
  logger.warn(`ToBe${title}Masked1`, `tag${title}`)
  const [prefix, text] = logged.mock.calls[0]!
  expect(text).toContain('[truncated')
  expect(text).not.toContain('ToBe')
  expect(prefix).not.toContain('xxxx')
})

test('checks for incomplete terminal titles after joining carriage returns', () => {
  using logged = vi.spyOn(console, 'log').mockImplementation(() => {})
  logger.info('message\x1b\r]0;unfinished title')
  expect(logged.mock.calls.flat().join('')).not.toContain('title')
})

test.each(['\x1b[', '\x9b'])(
  'keeps masking intact when a control sequence starting with %j crosses the input limit',
  (start) => {
    logger.setMaskables(maskables)
    using logged = vi.spyOn(console, 'log').mockImplementation(() => {})
    const color = `${start}${';'.repeat(MAX_LOG_MESSAGE_LENGTH)}31m`
    logger.warn(`ToBeMasked${color}1`)
    const text = logged.mock.calls[0]?.[1]
    expect(text).toContain('[truncated')
    expect(text).not.toContain('ToBe')
  },
)

test('keeps masking intact when a clipped error contains a title and a partial color code', () => {
  logger.setMaskables(maskables)
  using logged = vi.spyOn(console, 'log').mockImplementation(() => {})
  const error = new Error()
  const color = `\x1b[${';'.repeat(MAX_LOG_MESSAGE_LENGTH)}31m`
  error.stack = `read failed\x1b]title\nfield ToBeMasked${color}1\n    at download`
  logger.error(error)
  expect(logged.mock.calls.map(([, line]) => line)).toEqual([
    'read failed',
    'field … [truncated]',
    '    at download',
  ])
})

test.each([1, MAX_LOG_MESSAGE_LENGTH * 2])(
  'an unfinished title of length %d in an error message leaves its diagnostics intact',
  (size) => {
    logger.setMaskables(maskables)
    using logged = vi.spyOn(console, 'log').mockImplementation(() => {})
    const error = Object.assign(
      new Error(`read failed\x1b]0;unfinished title${'x'.repeat(size)}`, {
        cause: new Error('transfer interrupted'),
      }),
      { code: 'ERR_READ', statusCode: 503 },
    )
    logger.error(error)
    const text = logged.mock.calls.map(([, message]) => message).join('\n')
    expect(text).not.toContain('unfinished title')
    expect(text).toContain('read failed')
    expect(text).toContain('    at ')
    expect(text).toContain('ERR_READ')
    expect(text).toContain('503')
    expect(text).toContain('transfer interrupted')
  },
)

test('keeps the readable part of a short message with an unfinished title', () => {
  logger.setMaskables(['a'.repeat(32)])
  using logged = vi.spyOn(console, 'log').mockImplementation(() => {})
  try {
    logger.warn('WebDAV listing failed\x1b]unfinished')
    expect(logged.mock.calls[0]?.[1]).toContain('WebDAV listing failed')
  } finally {
    logger.setMaskables(maskables)
  }
})

test('omits a precise truncation count when masking changed the clipped text', () => {
  logger.setMaskables(maskables)
  using logged = vi.spyOn(console, 'log').mockImplementation(() => {})
  const prefix = 'x'.repeat(MAX_LOG_MESSAGE_LENGTH - 'ToBeMasked1'.length)
  logger.warn(`${prefix}ToBeMasked1 continued`)
  expect(logged.mock.calls[0]?.[1]).toMatch(/… \[truncated\]$/)
})

test('keeps the truncation count for formatted but unmasked text', () => {
  using logged = vi.spyOn(console, 'log').mockImplementation(() => {})
  const color = '\x1b[31m'
  logger.info(color + 'x'.repeat(MAX_LOG_MESSAGE_LENGTH))
  expect(logged.mock.calls[0]?.[1]).toMatch(/… \[truncated 5 chars\]$/)
})

test.each(['plain', 'error'])(
  'bounds title processing before logging a long %s message',
  (kind) => {
    using logged = vi.spyOn(console, 'log').mockImplementation(() => {})
    const message = `listing failed\x1b]title${'\r'.repeat(MAX_LOG_MESSAGE_LENGTH * 3)}\nbeyond the input limit`
    logger.warn(kind === 'plain' ? message : new Error(message))
    const text = logged.mock.calls.map(([, line]) => line).join('\n')
    expect(text).toContain('listing failed')
    expect(text).not.toContain('beyond the input limit')
    expect(text).toContain('[truncated')
  },
)

test.each([
  ['z'.repeat(32), 'WebDAV listing failed', ''],
  ['z'.repeat(20000), 'transfer interrupted', ''],
  ['abababac', 'transfer interrupted ', 'AbAbAb'],
  ['ToBeMasked(And)?Escaped', 'read error ', 'TOBEMASKED(AND)?'],
] as const)(
  'keeps diagnostics and removes only a matching partial value at the limit (case %#)',
  (maskable, diagnostic, partial) => {
    logger.setMaskables([maskable])
    using logged = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      const title = `\x1b]0;${'x'.repeat(MAX_LOG_MESSAGE_LENGTH)}\x07`
      logger.warn(
        `${diagnostic}${partial}${title}${maskable.slice(partial.length)}`,
      )
      const text = logged.mock.calls[0]?.[1]
      expect(text).toContain(`${diagnostic}… [truncated`)
    } finally {
      logger.setMaskables(maskables)
    }
  },
)

test('keeps only the unrelated prefix when a title ends a partial value', () => {
  logger.setMaskables(maskables)
  using logged = vi.spyOn(console, 'log').mockImplementation(() => {})
  logger.warn('WebDAV listing failed ToBeMasked\x1b]unfinished')
  expect(logged.mock.calls[0]?.[1]).toContain(
    'WebDAV listing failed … [truncated',
  )
})

test.each([
  ['blue', 'blue-green-orange', 'BLUE-green-or'],
  ['green', 'blue-green-orange', 'blue-GREEN-or'],
  ['blue-green', 'green-orange', 'blue-green-or'],
] as const)(
  'keeps overlapping values masked at the input limit (case %#)',
  (first, second, suffix) => {
    using logged = vi.spyOn(console, 'log').mockImplementation(() => {})
    const prefix = 'x'.repeat(MAX_LOG_MESSAGE_LENGTH - suffix.length)
    try {
      for (const order of [
        [first, second],
        [second, first],
      ]) {
        logger.setMaskables(order)
        logger.info(`${prefix}${suffix}ange`)
        const text = logged.mock.calls.at(-1)?.[1] as string
        expect(text.startsWith(prefix)).toBe(true)
        expect(text.slice(prefix.length)).toMatch(/^(?:\*{6})?… \[truncated/)
      }
    } finally {
      logger.setMaskables(maskables)
    }
  },
)

test('masks the entire span of overlapping complete values', () => {
  using logged = vi.spyOn(console, 'log').mockImplementation(() => {})
  try {
    logger.setMaskables(['abc', 'bcd', 'cdcd'])
    logger.info('before ABCdcd after')
    expect(logged.mock.calls[0]?.[1]).toBe('before ****** after')
  } finally {
    logger.setMaskables(maskables)
  }
})

test.each(['plain', 'provider'])(
  'keeps later lines of a %s message after an unfinished title',
  (kind) => {
    using logged = vi.spyOn(console, 'log').mockImplementation(() => {})
    const message =
      'listing failed\x1b]title\nmore details\x1b]title\u2028last line'
    logger.error(
      kind === 'plain'
        ? message
        : Object.assign(new Error(message), { name: 'ProviderApiError' }),
    )
    const lines = logged.mock.calls.map(([, text]) => text)
    expect(lines[0]).toBe('listing failed')
    expect(lines[1]).toBe('more details')
    expect(lines[2]).toMatch(/^last line/)
    expect(lines.join('')).not.toContain('title')
  },
)
