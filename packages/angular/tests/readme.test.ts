import { afterEach, expect, it } from 'vitest'
import { TestBed } from '@angular/core/testing'
import { App } from 'readme:app.ts'
import { SymbolPanel } from 'readme:symbol.ts'
import { DockistaComponent } from '../src'

afterEach(() => TestBed.resetTestingModule())

it('the quick start shows its panels', () => {
  const fixture = TestBed.createComponent(App)
  fixture.detectChanges()
  expect(fixture.nativeElement.textContent).toContain('Chart for BTC')
  expect(fixture.nativeElement.textContent).toContain('No open orders')
})

it('the example panel changes its state and follows the layout', () => {
  const fixture = TestBed.createComponent(DockistaComponent)
  const children = [{ type: 'panel', id: 'p', panelType: 'symbol', panelState: { symbol: 'BTC' } }] as const
  fixture.componentRef.setInput('panels', { symbol: SymbolPanel })
  fixture.componentRef.setInput('defaultLayout', { root: { type: 'stack', id: 's', children } })
  fixture.detectChanges()

  const { service } = fixture.componentInstance
  const panel: HTMLElement = fixture.nativeElement.querySelector('[data-panel-id=p]')
  panel.querySelector('button')!.click()
  service.dispatch({ type: 'maximize', nodeId: 's' })
  service.engine.flush()
  service.getComponentRef('p')!.changeDetectorRef.detectChanges()
  expect(panel.textContent!.replace(/\s+/g, ' ').trim()).toBe('ETHMaximized')
})
