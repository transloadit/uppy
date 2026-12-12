import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'

const optionsToc = createRequire(import.meta.url)(
  '../src/remark/options-toc.cjs',
)

const heading = (depth, id, value) => ({
  type: 'heading',
  depth,
  data: { id },
  children: [{ type: 'text', value }],
})

test('puts an OptionsToc under each "### Options" heading only', () => {
  const tree = {
    type: 'root',
    children: [
      heading(3, 'options', 'Options'),
      heading(4, 'id', 'id'),
      heading(4, 'options-1', 'Options'),
      heading(3, 'options-2', 'Options'),
    ],
  }

  optionsToc()(tree)

  assert.deepEqual(
    tree.children.map((n) =>
      n.type === 'heading' ? n.data.id : n.attributes[0].value,
    ),
    ['options', 'options', 'id', 'options-1', 'options-2', 'options-2'],
  )
  assert.equal(tree.children[1].name, 'OptionsToc')
})
