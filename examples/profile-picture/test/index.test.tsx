import { expect, test } from 'vitest'
import { userEvent } from 'vitest/browser'
import { render } from 'vitest-browser-react'

import App from '../src/App'

// Uploads go to the in-memory endpoint from vite.config.ts, which the test
// server runs too.

const photoName = 'Mara Okafor’s profile photo'
const filePicker = () =>
  document.querySelector('input[id^="uppy-file-input"]') as HTMLInputElement
const storedPhoto = async () => {
  const response = await fetch('/api/avatar')
  return response.ok ? await response.text() : null
}
const photoSrc = () =>
  (document.querySelector(`img[alt="${photoName}"]`) as HTMLImageElement).src

test('adds a profile photo and saves it', async () => {
  const screen = await render(<App />)
  await expect
    .element(screen.getByText('Mara Okafor, no photo yet'))
    .toBeInTheDocument()

  await userEvent.upload(
    filePicker(),
    new File(['first photo'], 'first.png', { type: 'image/png' }),
  )

  await expect.element(screen.getByAltText(photoName)).toBeVisible()
  await expect
    .element(screen.getByText('Photo saved. Neighbours see it from now on.'))
    .toBeVisible()
  expect(await storedPhoto()).toBe('first photo')
})

test('replaces the photo when another one is picked', async () => {
  const screen = await render(<App />)
  await userEvent.upload(
    filePicker(),
    new File(['first photo'], 'first.png', { type: 'image/png' }),
  )
  await expect.element(screen.getByAltText(photoName)).toBeVisible()
  const firstSrc = photoSrc()

  await userEvent.upload(
    filePicker(),
    new File(['second photo'], 'second.png', { type: 'image/png' }),
  )

  await expect.poll(photoSrc).not.toBe(firstSrc)
  expect(document.querySelectorAll(`img[alt="${photoName}"]`)).toHaveLength(1)
  await expect.poll(storedPhoto).toBe('second photo')
  await expect
    .element(screen.getByText('Photo saved. Neighbours see it from now on.'))
    .toBeVisible()
})

test('keeps the current photo when a file is refused', async () => {
  const screen = await render(<App />)
  await userEvent.upload(
    filePicker(),
    new File(['first photo'], 'first.png', { type: 'image/png' }),
  )
  await expect.element(screen.getByAltText(photoName)).toBeVisible()
  await expect.poll(storedPhoto).toBe('first photo')
  const firstSrc = photoSrc()

  await userEvent.upload(
    filePicker(),
    new File(['%PDF'], 'report.pdf', { type: 'application/pdf' }),
  )

  await expect
    .element(
      screen.getByText(
        'report.pdf can’t be used. Choose an image up to 5 MB. Your current photo is unchanged.',
      ),
    )
    .toBeVisible()
  expect(photoSrc()).toBe(firstSrc)
  expect(await storedPhoto()).toBe('first photo')
})

test('removes the photo', async () => {
  const screen = await render(<App />)
  await userEvent.upload(
    filePicker(),
    new File(['first photo'], 'first.png', { type: 'image/png' }),
  )
  await expect.element(screen.getByAltText(photoName)).toBeVisible()
  await expect.poll(storedPhoto).toBe('first photo')

  await screen.getByRole('button', { name: 'Remove photo' }).click()

  await expect
    .element(screen.getByText('Mara Okafor, no photo yet'))
    .toBeInTheDocument()
  await expect
    .element(screen.getByRole('button', { name: 'Add a photo' }))
    .toBeVisible()
  await expect.poll(storedPhoto).toBeNull()
})
