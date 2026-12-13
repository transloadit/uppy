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
const details = (...children) => ({
  type: 'mdxJsxFlowElement',
  name: 'Details',
  attributes: [],
  children,
})
const ids = (tree) =>
  tree.children.map((n) =>
    n.type === 'heading' ? n.data.id : n.name === 'OptionsToc' ? 'TOC' : 'p',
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

test('excludes options inside a <details> block', () => {
  const tree = {
    type: 'root',
    children: [
      heading(3, 'options', 'Options'),
      heading(4, 'id'),
      details(paragraph, heading(4, 'params'), heading(4, 'fields')),
      heading(3, 'events', 'Events'),
      details(heading(4, 'not-an-option')),
    ],
  }

  optionsToc()(tree)

  assert.deepEqual(tree.children[1].attributes[1], {
    type: 'mdxJsxAttribute',
    name: 'exclude',
    value: 'params fields',
  })
})
