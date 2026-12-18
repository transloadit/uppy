const transloaditUrl = require('../utils/transloadit-url.cjs')

const skipAttributes = new Set(['download', 'data-no-utm', 'dataNoUtm'])

function skipsMdxLink({ name, value }) {
  if (name === 'download' && value?.type === 'mdxJsxAttributeValueExpression') {
    return value.value.trim() !== 'false'
  }
  return skipAttributes.has(name)
}

function placementFor(file, section) {
  const filePath = (file?.path ?? '').replaceAll('\\', '/')
  if (section === 'pages' && /(?:^|\/)privacy-policy\.mdx?$/i.test(filePath)) {
    return { campaign: 'privacy', placement: 'privacy-policy' }
  }
  const parts = filePath.split('/')
  const index = parts.lastIndexOf(section)
  const relative =
    index === -1 ? parts.at(-1) : parts.slice(index + 1).join('/')
  const slug = relative
    .replace(/\.mdx?$/i, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
  return { campaign: section, placement: slug || section }
}

module.exports = function transloaditUtm({ section }) {
  return (tree, file) => {
    const { campaign, placement } = placementFor(file, section)
    const tag = (href) => transloaditUrl(href, campaign, placement)

    function visit(node) {
      const name = node.tagName ?? node.name
      if (name === 'pre' || name === 'code') return

      if (node.type === 'element' && name === 'a') {
        const props = node.properties
        if (
          typeof props?.href === 'string' &&
          !Object.keys(props).some(
            (key) =>
              skipAttributes.has(key) &&
              props[key] !== false &&
              props[key] !== undefined,
          )
        ) {
          props.href = tag(props.href)
        }
      } else if (
        (node.type === 'mdxJsxTextElement' ||
          node.type === 'mdxJsxFlowElement') &&
        (name === 'a' || name === 'Link') &&
        !node.attributes.some(skipsMdxLink)
      ) {
        for (const attr of node.attributes) {
          if (
            (attr.name === 'href' || (name === 'Link' && attr.name === 'to')) &&
            typeof attr.value === 'string'
          ) {
            attr.value = tag(attr.value)
          }
        }
      }

      for (const child of node.children ?? []) visit(child)
    }

    visit(tree)
  }
}
