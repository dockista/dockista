import { afterEach, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import App from 'readme:App.tsx'
import { Desk } from 'readme:Desk.tsx'
import { Notes } from 'readme:Notes.tsx'
import { Dockista } from '../src'
import esm from '../dist/index.js?raw'
import cjs from '../dist/index.cjs?raw'

afterEach(cleanup)

it('the quick start shows its panels', () => {
  render(<App />)
  expect(screen.getByText('Chart for BTC')).toBeTruthy()
  expect(screen.getByText('No open orders')).toBeTruthy()
})

it('the toolbar resets the layout', async () => {
  const { container } = render(<Desk />)
  const orders = () => screen.queryByText('No open orders')
  fireEvent.click(container.querySelector('[aria-label="Close Orders"]')!)
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
  expect(orders()).toBeNull()
  fireEvent.click(screen.getByText('Reset layout'))
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
  expect(orders()).toBeTruthy()
})

it('the notes keep what is typed', () => {
  render(
    <Dockista
      defaultLayout={{ root: { type: 'panel', panelType: 'notes', title: 'Notes', panelState: { text: 'a' } } }}
      panels={{ notes: Notes }}
    />,
  )
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'ab' } })
  expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('ab')
})

// Without it, importing the package in a React Server Component fails.
it('the built files start with "use client"', () => {
  expect(esm.startsWith('"use client";')).toBe(true)
  expect(cjs.startsWith('"use client";')).toBe(true)
})
