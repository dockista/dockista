// Angular test bootstrap. zone.js + the JIT compiler are imported HERE, in this package's
// own vitest process only. Under `pnpm -r test` each package runs its own `vitest run`, so
// zone.js's global patching (setTimeout/Promise/etc.) never leaks into the core/dom/react/
// vue test runs. `@angular/compiler` is required because the library ships partially-Ivy
// compiled (ng-packagr), and test components are JIT-compiled at runtime.
import 'zone.js'
import '@angular/compiler'
import { getTestBed } from '@angular/core/testing'
import {
  BrowserDynamicTestingModule,
  platformBrowserDynamicTesting,
} from '@angular/platform-browser-dynamic/testing'

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting())
