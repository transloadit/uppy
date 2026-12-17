import './app.css'

import type Uppy from '@uppy/core'

import { UppyContextProvider } from '@uppy/react'
import { useState } from 'react'

import { Avatar } from './Avatar'
import { LendingCard } from './LendingCard'
import { createProfilePhotoUppy, useProfilePhoto } from './profilePhoto'

const member = {
  name: 'Mara Okafor',
  street: '14 Larch Row',
  since: 'March 2023',
}

const loans = [
  { tool: 'Tile cutter', from: 'Dev at number 9', due: 'Thursday' },
  { tool: 'Extension ladder, 4 m', from: 'Ines at number 22', due: 'Sunday' },
  { tool: 'Orbital sander', from: 'the shed itself', due: 'next Friday' },
]

const pages = ['The shed', 'Your loans', 'Your shelf', 'Neighbours', 'Account']

export default function App() {
  const [uppy] = useState(createProfilePhotoUppy)

  return (
    <UppyContextProvider uppy={uppy}>
      <Account uppy={uppy} />
    </UppyContextProvider>
  )
}

function Account({ uppy }: { uppy: Uppy }) {
  const photo = useProfilePhoto(uppy)
  const photoSrc = photo.status === 'none' ? undefined : photo.src

  return (
    <div className="min-h-screen md:grid md:grid-cols-[13rem_1fr]">
      <nav aria-label="Borrow Shed" className="bg-ink px-5 py-6 text-panel">
        <p className="display text-2xl font-extrabold">Borrow Shed</p>
        <ul className="mt-6 flex flex-wrap gap-x-1 gap-y-1 md:mt-10 md:flex-col">
          {pages.map((page) => {
            const isCurrent = page === 'Account'
            return (
              <li key={page}>
                <a
                  href="#top"
                  aria-current={isCurrent ? 'page' : undefined}
                  className={`block rounded-md px-3 py-2 ${
                    isCurrent
                      ? 'bg-hiviz font-semibold text-ink'
                      : 'text-panel/80 hover:bg-panel/10 hover:text-panel'
                  }`}
                >
                  {page}
                </a>
              </li>
            )
          })}
        </ul>
      </nav>

      <main id="top" className="max-w-5xl px-5 py-8 md:px-10 md:py-10">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <h1 className="display text-4xl font-extrabold md:text-5xl">
            Your account
          </h1>
          <p className="flex items-center gap-3 text-[15px] text-steel">
            Signed in as {member.name.split(' ')[0]}
            <Avatar name={member.name} src={photoSrc} size="sm" decorative />
          </p>
        </header>

        <div className="mt-8 grid items-start gap-6 lg:grid-cols-[minmax(0,23rem)_1fr]">
          <LendingCard member={member} photo={photo} />

          <div className="grid gap-6">
            <section
              aria-labelledby="neighbours-heading"
              className="rounded-md border-[1.5px] border-ink bg-panel px-6 py-5"
            >
              <h2
                id="neighbours-heading"
                className="display text-2xl font-bold"
              >
                What neighbours see
              </h2>
              <p className="mt-1 max-w-[52ch] text-steel">
                Your photo goes with every request you send, so people know who
                will be at the door.
              </p>
              <div className="mt-4 flex items-center gap-4 rounded-md border-[1.5px] border-dashed border-steel px-4 py-3">
                <Avatar
                  name={member.name}
                  src={photoSrc}
                  size="md"
                  decorative
                />
                <p>
                  <span className="font-semibold">
                    {member.name} asked to borrow your cordless drill
                  </span>
                  <span className="block text-[15px] text-steel">
                    Saturday morning, back by Sunday evening
                  </span>
                </p>
              </div>
            </section>

            <section
              aria-labelledby="loans-heading"
              className="rounded-md border-[1.5px] border-ink bg-panel px-6 py-5"
            >
              <h2 id="loans-heading" className="display text-2xl font-bold">
                On loan to you
              </h2>
              <ul className="mt-2">
                {loans.map((loan) => (
                  <li
                    key={loan.tool}
                    className="flex items-baseline justify-between gap-4 border-t border-ink/15 py-3 first:border-t-0"
                  >
                    <p>
                      <span className="font-semibold">{loan.tool}</span>
                      <span className="block text-[15px] text-steel">
                        from {loan.from}
                      </span>
                    </p>
                    <p className="shrink-0 text-right">
                      <span className="block text-[15px] text-steel">
                        Back by
                      </span>
                      {loan.due}
                    </p>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        </div>
      </main>
    </div>
  )
}
