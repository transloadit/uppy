import type React from 'react'

import Link from '@docusaurus/Link'
import Heading from '@theme/Heading'

import IconAngular from '../../../static/img/angular.svg'
import IconNextjs from '../../../static/img/nextjs.svg'
import IconReact from '../../../static/img/react.svg'
import IconReactRouter from '../../../static/img/react-router.svg'
import IconSvelte from '../../../static/img/svelte.svg'
import IconVue from '../../../static/img/vue.svg'
import frameworks from '../../frameworks.json'
import styles from './styles.module.css'

type Props = {
  items: Array<{
    name: string
    description: string
    link: string
    icon?: React.ReactNode
  }>
}

const frameworkIcons: Record<string, React.ComponentType> = {
  nextjs: IconNextjs,
  reactrouter: IconReactRouter,
  sveltekit: IconSvelte,
  react: IconReact,
  vue: IconVue,
  svelte: IconSvelte,
  angular: IconAngular,
}

export const QuickStartLinks = (props: Props) => {
  return (
    <section className={styles.section}>
      {props.items.map((item, idx) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: Items don’t have a unique identifier.
        <Link key={idx} to={item.link}>
          <div className={styles.item}>
            <Heading as="h2">{item.name}</Heading>
            <p>{item.description}</p>
          </div>
        </Link>
      ))}
    </section>
  )
}

export const Frameworks = () => {
  return (
    <section className={styles.section}>
      {frameworks.map((framework) => {
        const Icon = frameworkIcons[framework.id]
        const dataFramework =
          framework.id === 'sveltekit' ? 'svelte' : framework.id
        return (
          <Link key={framework.id} to={framework.link}>
            <div data-framework={dataFramework} className={styles.item}>
              {Icon && <Icon />}
              <div>
                <Heading as="h2">{framework.name}</Heading>
                {framework.description && <p>{framework.description}</p>}
              </div>
            </div>
          </Link>
        )
      })}
    </section>
  )
}
