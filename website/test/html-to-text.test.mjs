import assert from 'node:assert/strict'
import { test } from 'node:test'

import { htmlToText } from '../src/utils/html-to-text.ts'

test('strips tags and decodes entities', () => {
  assert.equal(
    htmlToText(
      '<code>on(&#x27;event&#39;, a &amp;&amp; b)</code> &lt;Tag /&gt;',
    ),
    "on('event', a && b) <Tag />",
  )
  assert.equal(htmlToText('&quot;x&quot; &nbsp;'), '"x" &nbsp;')
})
