# @dockista/theme

Themes for [dockista](https://github.com/dockista/dockista): dark, light, graphite and high contrast
as plain CSS files, and a small theme manager to change design tokens at runtime.

## Install

```bash
npm install @dockista/theme
```

You also need `@dockista/dom/base.css`, which comes with
[`@dockista/dom`](https://www.npmjs.com/package/@dockista/dom).

## Use a CSS theme

```ts
import '@dockista/dom/base.css'
import '@dockista/theme/dark.css'
```

| File | Class on the root | For `setTheme()` | |
| --- | --- | --- | --- |
| `dark.css` | none, or `dk-theme-dark` | `darkTheme` | The default. |
| `light.css` | `dk-theme-light` | `lightTheme` | |
| `graphite.css` | `dk-theme-graphite` | `graphiteTheme` | Dark with a blue tint. |
| `contrast.css` | `dk-theme-contrast` | `contrastTheme` | High contrast on black. Text has at least 7:1, lines and icons 4.5:1. |
| `contrast-light.css` | `dk-theme-contrast-light` | `contrastLightTheme` | The same on white. |
| `auto.css` | none, or `dk-theme-auto` | `followSystem()` | Light or dark, as the system is set. Import it in place of `dark.css`. |
| `spaced.css` | `dk-spaced` | | Groups as cards with a gap. Goes with every theme, see below. |

To offer several themes, import their files and set the class on the layout's root element after it
is mounted:

```ts
import '@dockista/theme/light.css'
import '@dockista/theme/graphite.css'

document.querySelector('.dk-root')!.classList.add('dk-theme-light') // or dk-theme-graphite
```

Most people change two variables: the accent color and the height of the tabs. Use the selector of
the theme, in a stylesheet that is loaded after it:

```css
.dk-root.dk-theme-light {
  --dk-color-tab-focused-bg: #e8590c; /* the bar on the active tab, and badges with black text */
  --dk-header-height: 28px;
}
```

## Groups as cards

`spaced.css` separates the groups by a gap and rounds their corners. The gap is as wide as the
splitters, so set `splitterSize` too:

```ts
import '@dockista/theme/spaced.css'

const renderer = createDomRenderer({ splitterSize: 8 })
renderer.mount(container, engine)
renderer.getRootElement()!.classList.add('dk-spaced')
```

`--dk-card-radius` is the radius of the cards, 8px if you do not set it. The `borderRadius` token
stays responsible for menus and tabs.

## Change the theme at runtime

```ts
import { createThemeManager, contrastLightTheme, contrastTheme, darkTheme, lightTheme } from '@dockista/theme'

const theme = createThemeManager(document.querySelector<HTMLElement>('.dk-root')!)

theme.setTheme(lightTheme)
theme.setToken('colorBackground', '#101014')
theme.setTokens({ fontSize: '12px', headerHeight: '28px' })

theme.followSystem() // darkTheme or lightTheme, and changes along with the system
theme.followSystem(contrastTheme, contrastLightTheme) // or two themes of your choice

const stop = theme.onThemeChange((changed) => console.log(changed))

theme.setTheme(darkTheme)
theme.clearTheme() // removes everything set above, the CSS theme shows again

stop()
theme.destroy()
```

The manager writes CSS custom properties to the element's `style`, so its values win over the CSS
files. It does not touch classes such as `dk-spaced`. `followSystem()` ends with the next
`setTheme()`, `clearTheme()` or `destroy()`. A renderer uses the same root element for every mount,
so the theme stays when you unmount and mount it again.

## Tokens

The `ThemeDefinition` type lists all tokens: surfaces, borders, `colorText` for the text in your
panels, `colorScheme` (`'dark'` or `'light'`) for native scrollbars and form controls, tab and
header colors, splitter, drop indicator, controls, `colorFocusRing` for the outline of what has the
keyboard focus, `colorBadgeText`, `colorGuide` for the lines a floating window snaps to,
`headerHeight`, `tabPadding`, `borderRadius`, `fontFamily`, `fontSize`, `shadowDrag` and
`transitionSpeed`. Each one maps to a `--dk-*` custom property, so you can also write a theme in CSS
alone.

The splitter thickness is not a token. It is the `splitterSize` option of `createDomRenderer`.

## License

MIT
