// Code blocks of the README, see tests/readme.mts in the root of the repository.
declare module 'readme:App.tsx' {
  const App: import('react').ComponentType
  export default App
}
declare module 'readme:Desk.tsx' {
  export const Desk: import('react').ComponentType
}
declare module 'readme:Notes.tsx' {
  export const Notes: import('react').ComponentType
}

declare module '*?raw' {
  const text: string
  export default text
}
