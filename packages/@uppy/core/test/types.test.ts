import type { PluginOpts } from '../lib/BasePlugin.js'
import type { UIPluginOptions } from '../lib/UIPlugin.js'
import type { UnknownPlugin } from '../lib/Uppy.js'
import type {
  Body,
  InternalMetadata,
  LocaleStrings,
  Meta,
  UppyFile,
} from '../lib/utils/index.js'

import { expectTypeOf, test } from 'vitest'

import BasePlugin from '../lib/BasePlugin.js'
import UIPlugin from '../lib/UIPlugin.js'
import Uppy from '../lib/Uppy.js'

interface Opts extends UIPluginOptions {
  foo: string
  locale?: LocaleStrings<{ strings: { bar: string; baz: string } }>
}
class TestPlugin<M extends Meta, B extends Body> extends UIPlugin<Opts, M, B> {
  constructor(uppy: Uppy<M, B>, opts?: Opts) {
    super(uppy, opts)
    this.id = 'TestPlugin'
    this.type = 'acquirer'
  }
}

test('can add locale strings without type error', () => {
  new Uppy().use(TestPlugin, {
    foo: 'bar',
    locale: { strings: { bar: '' } },
  })
})

test('can use Uppy class without generics', () => {
  using core = new Uppy()
  expectTypeOf(core).toEqualTypeOf<Uppy<Meta, Record<string, never>>>()
})

test('can .use() a plugin', () => {
  using core = new Uppy().use(TestPlugin)
  expectTypeOf(core).toEqualTypeOf<Uppy<Meta, Record<string, never>>>()
})

test('can .getPlugin() with a generic', () => {
  using core = new Uppy().use(TestPlugin)
  const plugin = core.getPlugin<TestPlugin<any, any>>('TestPlugin')
  const plugin2 = core.getPlugin('TestPlugin')
  expectTypeOf(plugin).toEqualTypeOf<TestPlugin<any, any> | undefined>()
  expectTypeOf(plugin2).toEqualTypeOf<
    // The default type
    | UnknownPlugin<Meta, Record<string, never>, Record<string, unknown>>
    | undefined
  >()
})

test('Meta and Body generic move through the Uppy class', async () => {
  type M = { foo: string }
  type B = { bar: string }
  using core = new Uppy<M, B>()

  core.addUploader(() => Promise.resolve())

  core.on('complete', (result) => {
    expectTypeOf(result.successful?.[0]?.response?.body).toEqualTypeOf<
      B | undefined
    >()
  })

  const id = core.addFile({
    source: 'vi',
    name: 'foo.jpg',
    type: 'image/jpeg',
    data: new Blob(),
  })

  expectTypeOf(core.getFile(id).meta).toEqualTypeOf<InternalMetadata & M>()

  await core.upload()
})

class TestRegistryPlugin<M extends Meta, B extends Body> extends BasePlugin<
  Record<string, never>,
  M,
  B
> {
  constructor(uppy: Uppy<M, B>) {
    super(uppy, {})
    this.id = 'TestRegistryPlugin'
    this.type = 'acquirer'
  }
}

// Augment the Type Registry with our test plugin
declare module '@uppy/core' {
  interface PluginTypeRegistry<M extends Meta, B extends Body> {
    TestRegistryPlugin: TestRegistryPlugin<M, B>
  }
}

test('Type Registry: getPlugin with registered plugin name returns correct type', () => {
  using uppy = new Uppy()
  uppy.use(TestRegistryPlugin)

  // When using a registered plugin name, TypeScript should infer the correct type from PluginTypeRegistry
  const plugin = uppy.getPlugin('TestRegistryPlugin')

  expectTypeOf(plugin).toEqualTypeOf<
    TestRegistryPlugin<Meta, Record<string, never>> | undefined
  >()
})

test('Type Registry: getPlugin with unregistered name returns UnknownPlugin', () => {
  using uppy = new Uppy()

  // When using a non-registered string, should return UnknownPlugin
  const plugin = uppy.getPlugin('SomeRandomPlugin')

  expectTypeOf(plugin).toEqualTypeOf<
    UnknownPlugin<Meta, Record<string, never>> | undefined
  >()
})

test('Type Registry: getPlugin with dynamic string returns UnknownPlugin', () => {
  using uppy = new Uppy()
  const pluginName: string = 'DynamicName'

  // Dynamic string should use the fallback overload unlike literal string
  const plugin = uppy.getPlugin(pluginName)

  expectTypeOf(plugin).toEqualTypeOf<
    UnknownPlugin<Meta, Record<string, never>> | undefined
  >()
})

test('Type Registry: works with custom Meta and Body types', () => {
  type CustomMeta = { userId: string; timestamp: number }
  type CustomBody = { encrypted: boolean }

  // With custom Meta and Body types
  using uppy = new Uppy<CustomMeta, CustomBody>()
  uppy.use(TestRegistryPlugin)

  const plugin = uppy.getPlugin('TestRegistryPlugin')

  expectTypeOf(plugin).toEqualTypeOf<
    TestRegistryPlugin<CustomMeta, CustomBody> | undefined
  >()
})

interface GenericCallbackOpts<M extends Meta, B extends Body>
  extends PluginOpts {
  onFile: (file: UppyFile<M, B>) => boolean
  getKey?: (file: UppyFile<M, B>) => string
}

class GenericCallbackPlugin<M extends Meta, B extends Body> extends BasePlugin<
  GenericCallbackOpts<M, B>,
  M,
  B
> {
  constructor(uppy: Uppy<M, B>, opts: GenericCallbackOpts<M, B>) {
    super(uppy, opts)
    this.id = opts.id ?? 'GenericCallbackPlugin'
    this.type = 'uploader'
  }
}

class OptionalGenericOptsPlugin<
  M extends Meta,
  B extends Body,
> extends BasePlugin<Partial<GenericCallbackOpts<M, B>>, M, B> {
  constructor(uppy: Uppy<M, B>, opts?: Partial<GenericCallbackOpts<M, B>>) {
    super(uppy, opts)
    this.id = opts?.id ?? 'OptionalGenericOptsPlugin'
    this.type = 'uploader'
  }
}

class NarrowMetaPlugin<
  M extends { tenantId: string },
  B extends Body,
> extends BasePlugin<PluginOpts & { onMeta?: (meta: M) => string }, M, B> {
  constructor(
    uppy: Uppy<M, B>,
    opts?: PluginOpts & { onMeta?: (meta: M) => string },
  ) {
    super(uppy, opts)
    this.id = opts?.id ?? 'NarrowMetaPlugin'
    this.type = 'uploader'
  }
}

test('use() preserves custom Meta and Body generics in plugin options', () => {
  type CustomMeta = { uploadIntentId?: string; count: number }
  type CustomBody = { location: string; etag?: string }

  using uppy = new Uppy<CustomMeta, CustomBody>()

  uppy.use(GenericCallbackPlugin, {
    onFile(file) {
      expectTypeOf(file.meta).toEqualTypeOf<InternalMetadata & CustomMeta>()
      expectTypeOf(file.meta.uploadIntentId).toEqualTypeOf<string | undefined>()
      expectTypeOf(file.meta.count).toEqualTypeOf<number>()
      expectTypeOf(file.response?.body).toEqualTypeOf<CustomBody | undefined>()
      return Boolean(file.meta.uploadIntentId)
    },
    getKey(file) {
      expectTypeOf(file.meta).toEqualTypeOf<InternalMetadata & CustomMeta>()
      return file.meta.uploadIntentId ?? 'default'
    },
  })

  // Optional options plugin preserves generics both with and without options
  uppy.use(OptionalGenericOptsPlugin)
  uppy.use(OptionalGenericOptsPlugin, {
    id: 'OptionalGenericOptsPlugin2',
    onFile(file) {
      expectTypeOf(file.meta).toEqualTypeOf<InternalMetadata & CustomMeta>()
      expectTypeOf(file.response?.body).toEqualTypeOf<CustomBody | undefined>()
      return true
    },
  })

  // Explicit instantiation expression continues to work
  uppy.use(GenericCallbackPlugin<CustomMeta, CustomBody>, {
    id: 'ExplicitGenericPlugin',
    onFile(file) {
      expectTypeOf(file.meta).toEqualTypeOf<InternalMetadata & CustomMeta>()
      return true
    },
  })

  // Missing required options, extra arguments, and excess properties remain errors
  // Type-only assertions inside an unexecuted guard so they don't throw at runtime
  if (false as boolean) {
    // @ts-expect-error GenericCallbackPlugin requires options
    uppy.use(GenericCallbackPlugin)

    // @ts-expect-error TestRegistryPlugin takes no options
    uppy.use(TestRegistryPlugin, {})

    uppy.use(GenericCallbackPlugin, {
      onFile: () => true,
      // @ts-expect-error unknown option should fail excess property checking
      unknownOption: 123,
    })

    // @ts-expect-error CustomMeta does not satisfy NarrowMetaPlugin's meta constraint
    uppy.use(NarrowMetaPlugin)
  }

  using tenantUppy = new Uppy<{ tenantId: string; extra: number }>()
  tenantUppy.use(NarrowMetaPlugin, {
    onMeta(meta) {
      expectTypeOf(meta).toEqualTypeOf<{ tenantId: string; extra: number }>()
      return meta.tenantId
    },
  })
})

interface ResponseCallbackOpts<M extends Meta, B extends Body>
  extends PluginOpts {
  endpoint: string | ((file: UppyFile<M, B>) => string)
  headers?: (file: UppyFile<M, B>) => Record<string, string>
  getResponseData?: () => B
}

class ResponseCallbackPlugin<M extends Meta, B extends Body> extends BasePlugin<
  ResponseCallbackOpts<M, B>,
  M,
  B
> {
  constructor(uppy: Uppy<M, B>, opts: ResponseCallbackOpts<M, B>) {
    super(uppy, opts)
    this.id = opts.id ?? 'ResponseCallbackPlugin'
    this.type = 'uploader'
  }
}

interface AltEndpointOpts<M extends Meta, B extends Body> extends PluginOpts {
  endpoint?: string
  chunkSize?: number
  onChunk?: (file: UppyFile<M, B>) => void
}

class AltEndpointPlugin<M extends Meta, B extends Body> extends BasePlugin<
  AltEndpointOpts<M, B>,
  M,
  B
> {
  constructor(uppy: Uppy<M, B>, opts: AltEndpointOpts<M, B>) {
    super(uppy, opts)
    this.id = opts.id ?? 'AltEndpointPlugin'
    this.type = 'uploader'
  }
}

test('use() preserves compatibility with default Body, exported options, explicit type arguments, and plugin unions', () => {
  // Default Uppy (B = Record<string, never>) still accepts nonempty response bodies
  using defaultUppy = new Uppy()
  defaultUppy.use(ResponseCallbackPlugin, {
    endpoint: '/upload',
    getResponseData: () => ({ url: 'https://example.com/file' }),
  })

  // Custom Meta with omitted Body preserves Meta while still accepting nonempty response bodies
  type CustomMeta = { uploadIntentId?: string }
  using customMetaUppy = new Uppy<CustomMeta>()
  customMetaUppy.use(ResponseCallbackPlugin, {
    endpoint: '/upload',
    headers(file) {
      expectTypeOf(file.meta.uploadIntentId).toEqualTypeOf<string | undefined>()
      return { 'x-id': file.meta.uploadIntentId ?? '' }
    },
    getResponseData: () => ({ url: 'https://example.com/file' }),
  })

  // Exported options typed with default Body remain assignable on default and specialized Uppy instances
  const exportedOpts: ResponseCallbackOpts<Meta, Body> = {
    id: 'ExportedOptsPlugin',
    endpoint: '/upload',
  }
  defaultUppy.use(ResponseCallbackPlugin, exportedOpts)
  customMetaUppy.use(ResponseCallbackPlugin, {
    ...exportedOpts,
    id: 'ExportedOptsOnCustomMeta',
  })

  // Explicit Body generic is inferred on response callbacks
  using explicitBodyUppy = new Uppy<CustomMeta, { ok: boolean }>()
  explicitBodyUppy.use(ResponseCallbackPlugin, {
    endpoint: '/upload',
    headers(file) {
      expectTypeOf(file.meta.uploadIntentId).toEqualTypeOf<string | undefined>()
      expectTypeOf(file.response?.body).toEqualTypeOf<
        { ok: boolean } | undefined
      >()
      return {}
    },
    getResponseData: () => ({ ok: true }),
  })
  explicitBodyUppy.use(ResponseCallbackPlugin, {
    ...exportedOpts,
    id: 'ExportedOptsOnExplicitBody',
  })

  // Generic wrapper preserves its constrained Body generic instead of widening to Body
  function installGeneric<B extends { key?: string }>(uppy: Uppy<Meta, B>) {
    uppy.use(ResponseCallbackPlugin, {
      endpoint: '/upload',
      headers(file) {
        const body: B | undefined = file.response?.body
        const key: string | undefined = body?.key
        expectTypeOf(key).toEqualTypeOf<string | undefined>()
        return key ? { 'x-key': key } : {}
      },
    })
  }
  void installGeneric

  // Explicit plugin type argument (`uppy.use<typeof Plugin>(Plugin, opts)`) remains supported
  defaultUppy.use<typeof AltEndpointPlugin>(AltEndpointPlugin, {
    id: 'ExplicitTypeArgPlugin',
    endpoint: '/upload',
  })

  // Extracting parameter types and binding `use()` remain supported
  const boundUse = defaultUppy.use.bind(defaultUppy, AltEndpointPlugin)
  boundUse({ id: 'BoundPlugin', endpoint: '/upload' })
  type UseParams = Parameters<Uppy['use']>
  const checkUseParams: UseParams = [AltEndpointPlugin, { endpoint: '/upload' }]
  void checkUseParams
  type SpecificUseParams = Parameters<
    typeof defaultUppy.use<typeof AltEndpointPlugin>
  >
  const checkSpecificUseParams: SpecificUseParams = [
    AltEndpointPlugin,
    { endpoint: '/upload' },
  ]
  void checkSpecificUseParams

  // Conditional union of plugin constructors accepts shared valid options
  const useAlt = Math.random() > 2
  defaultUppy.use(useAlt ? AltEndpointPlugin : ResponseCallbackPlugin, {
    id: 'UnionPlugin',
    endpoint: '/upload',
  })

  // Negative checks (unexecuted so they don't throw at runtime)
  if (false as boolean) {
    defaultUppy.use(ResponseCallbackPlugin, {
      endpoint: '/upload',
      // @ts-expect-error non-Body return type is rejected
      getResponseData: () => 123,
    })

    defaultUppy.use<typeof AltEndpointPlugin>(AltEndpointPlugin, {
      endpoint: '/upload',
      // @ts-expect-error excess property rejected on explicit type argument call
      unknownOption: 123,
    })
  }
})
