import '@any-listen/extension-kit'

declare global {
  // Provided by the Any Listen extension sandbox.
  class AbortController {
    readonly signal: { readonly aborted: boolean }
    abort(): void
  }
}
