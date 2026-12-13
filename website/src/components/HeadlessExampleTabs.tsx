import Link from '@docusaurus/Link'
import { usePluginData } from '@docusaurus/useGlobalData'
import CodeBlock from '@theme/CodeBlock'
import TabItem from '@theme/TabItem'
import Tabs from '@theme/Tabs'

import examples from '../examples.json'
import styles from './HeadlessExampleTabs.module.css'

export default function HeadlessExampleTabs() {
  const sources = usePluginData('example-sources') as Record<string, string>

  return (
    <Tabs>
      {examples.headless.map(
        ({ directory, title, entry, language, stackblitz }) => (
          <TabItem key={directory} value={directory} label={title}>
            <div className={styles.card}>
              <div className={styles.header}>
                <Link
                  className={styles.fileLink}
                  href={`https://github.com/transloadit/uppy/blob/main/examples/${directory}/${entry}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  examples/{directory}/{entry}
                </Link>
                <Link
                  className="button button--primary button--sm"
                  href={stackblitz}
                  target="_blank"
                  rel="noreferrer"
                >
                  Open in StackBlitz
                </Link>
              </div>
              <div className={styles.codeWrap}>
                <CodeBlock language={language} showLineNumbers>
                  {sources[directory]}
                </CodeBlock>
              </div>
            </div>
          </TabItem>
        ),
      )}
    </Tabs>
  )
}
