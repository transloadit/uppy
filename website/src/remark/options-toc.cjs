/**
 * Option reference sections are long, and the sidebar TOC stops at h3, so the
 * individual options (h4) were only reachable by scrolling. This drops an
 * `<OptionsToc>` right under every `### Options` heading, so no page has to
 * maintain a list by hand. The component builds the list from the page's TOC,
 * which also holds the headings of imported partials such as the shared
 * Companion plugin options.
 *
 * It runs after Docusaurus's own heading plugin, so the ids are already set.
 */

const isOptionsHeading = (node) =>
  node.type === 'heading' &&
  node.depth === 3 &&
  node.children.length === 1 &&
  node.children[0].type === 'text' &&
  node.children[0].value === 'Options'

module.exports = function optionsToc() {
  return (tree) => {
    tree.children = tree.children.flatMap((node) =>
      isOptionsHeading(node)
        ? [
            node,
            {
              type: 'mdxJsxFlowElement',
              name: 'OptionsToc',
              attributes: [
                {
                  type: 'mdxJsxAttribute',
                  name: 'heading',
                  value: node.data.id,
                },
              ],
              children: [],
            },
          ]
        : [node],
    )
  }
}
