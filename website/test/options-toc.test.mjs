import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'

const optionsToc = createRequire(import.meta.url)(
  '../src/remark/options-toc.cjs',
)

const heading = (depth, id, value = id) => ({
  type: 'heading',
  depth,
  data: { id },
  children: [{ type: 'text', value }],
})
const paragraph = { type: 'paragraph', children: [] }
const element = (name) => ({
  type: 'mdxJsxFlowElement',
  name,
  attributes: [],
  children: [],
})
// What MDX gives for `import <name> from '<path>'`.
const importOf = (name, path) => ({
  type: 'mdxjsEsm',
  data: {
    estree: {
      body: [
        {
          type: 'ImportDeclaration',
          source: { value: path },
          specifiers: [{ type: 'ImportDefaultSpecifier', local: { name } }],
        },
      ],
    },
  },
})
const ids = (tree) =>
  tree.children.map((n) =>
    n.type === 'heading'
      ? n.data.id
      : n.name === 'OptionsToc'
        ? 'TOC'
        : (n.name ?? 'p'),
  )

test('puts an OptionsToc before the first option of each "### Options" section', () => {
  const tree = {
    type: 'root',
    children: [
      heading(3, 'options', 'Options'),
      paragraph,
      heading(4, 'id'),
      heading(4, 'options-1', 'Options'),
      heading(3, 'options-2', 'Options'),
      heading(3, 'methods', 'Methods'),
    ],
  }

  optionsToc()(tree)

  assert.deepEqual(ids(tree), [
    'options',
    'p',
    'TOC',
    'id',
    'options-1',
    'options-2',
    'TOC',
    'methods',
  ])
  assert.deepEqual(tree.children[2].attributes, [
    { type: 'mdxJsxAttribute', name: 'heading', value: 'options' },
  ])
})

test('puts the OptionsToc before an imported Markdown partial', () => {
  const tree = {
    type: 'root',
    children: [
      importOf('CompanionOptions', './_companion-options.mdx'),
      importOf('Tabs', '@theme/Tabs'),
      heading(3, 'options', 'Options'),
      element('Tabs'),
      element('CompanionOptions'),
      heading(4, 'clientId'),
    ],
  }

  optionsToc()(tree)

  assert.deepEqual(ids(tree).slice(2), [
    'options',
    'Tabs',
    'TOC',
    'CompanionOptions',
    'clientId',
  ])
})
