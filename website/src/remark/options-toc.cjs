/**
 * Option reference sections are long, and the options (h4) are easy to miss.
 * This adds an `<OptionsToc>` to every `### Options` section, so no page has to
 * maintain a list by hand. The component builds the list from the page's TOC,
 * which also holds the headings of imported partials such as the shared
 * Companion plugin options.
 *
 * The list goes right before the first option, so a section's intro (a tip, a
 * default config) stays under its heading. An imported Markdown partial counts
 * as an option there, since it renders option headings.
 *
 * It runs after Docusaurus's own heading plugin, so the ids are already set.
 */

const isOptionsHeading = (node) =>
  node.type === 'heading' &&
  node.depth === 3 &&
  node.children.length === 1 &&
  node.children[0].type === 'text' &&
  node.children[0].value === 'Options'

// Names of components imported from .md/.mdx files, found the same way as in
// Docusaurus's toc plugin.
const partialNames = (tree) =>
  new Set(
    tree.children
      .filter((node) => node.type === 'mdxjsEsm')
      .flatMap((node) => node.data?.estree?.body ?? [])
      .filter(
        (item) =>
          item.type === 'ImportDeclaration' &&
          /\.mdx?$/.test(item.source.value),
      )
      .flatMap((item) => item.specifiers)
      .filter((specifier) => specifier.type === 'ImportDefaultSpecifier')
      .map((specifier) => specifier.local.name),
  )

module.exports = function optionsToc() {
  return (tree) => {
    const children = tree.children
    const partials = partialNames(tree)
    for (let i = children.length - 1; i >= 0; i--) {
      if (!isOptionsHeading(children[i])) continue

      let end = children.findIndex(
        (node, j) => j > i && node.type === 'heading' && node.depth <= 3,
      )
      if (end === -1) end = children.length
      const firstOption = children
        .slice(i + 1, end)
        .findIndex(
          (node) =>
            (node.type === 'heading' && node.depth >= 4) ||
            (node.type === 'mdxJsxFlowElement' && partials.has(node.name)),
        )

      const at = firstOption === -1 ? i + 1 : i + 1 + firstOption
      children.splice(at, 0, {
        type: 'mdxJsxFlowElement',
        name: 'OptionsToc',
        attributes: [
          {
            type: 'mdxJsxAttribute',
            name: 'heading',
            value: children[i].data?.id,
          },
        ],
        children: [],
      })
    }
  }
}
