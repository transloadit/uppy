/**
 * Option reference sections are long, and the options (h4) are easy to miss.
 * This adds an `<OptionsToc>` to every `### Options` section, so no page has to
 * maintain a list by hand. The component builds the list from the page's TOC,
 * which also holds the headings of imported partials such as the shared
 * Companion plugin options.
 *
 * The list goes right before the first option, so a section's intro (a tip, a
 * default config) stays under its heading. Options inside a `<details>` block
 * (deprecated ones, on the Transloadit page) are hidden until it is opened, so
 * they are left out. Docusaurus has renamed the element to `Details` by now.
 *
 * It runs after Docusaurus's own heading plugin, so the ids are already set.
 */

const isOptionsHeading = (node) =>
  node.type === 'heading' &&
  node.depth === 3 &&
  node.children.length === 1 &&
  node.children[0].type === 'text' &&
  node.children[0].value === 'Options'

const headingIdsIn = (node) =>
  node.type === 'heading'
    ? [node.data?.id]
    : (node.children ?? []).flatMap(headingIdsIn)

module.exports = function optionsToc() {
  return (tree) => {
    const children = tree.children
    for (let i = children.length - 1; i >= 0; i--) {
      if (!isOptionsHeading(children[i])) continue

      let end = children.findIndex(
        (node, j) => j > i && node.type === 'heading' && node.depth <= 3,
      )
      if (end === -1) end = children.length
      const section = children.slice(i + 1, end)

      const firstOption = section.findIndex(
        (node) => node.type === 'heading' && node.depth >= 4,
      )
      const hidden = section
        .filter(
          (node) =>
            node.type === 'mdxJsxFlowElement' && /^details$/i.test(node.name),
        )
        .flatMap(headingIdsIn)
        .filter(Boolean)

      const attributes = [
        {
          type: 'mdxJsxAttribute',
          name: 'heading',
          value: children[i].data?.id,
        },
      ]
      if (hidden.length > 0) {
        attributes.push({
          type: 'mdxJsxAttribute',
          name: 'exclude',
          value: hidden.join(' '),
        })
      }
      const at = firstOption === -1 ? i + 1 : i + 1 + firstOption
      children.splice(at, 0, {
        type: 'mdxJsxFlowElement',
        name: 'OptionsToc',
        attributes,
        children: [],
      })
    }
  }
}
