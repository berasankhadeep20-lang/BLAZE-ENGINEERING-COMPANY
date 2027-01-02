# ADR 0015: No browser prompt() boxes

**Status:** accepted (v0.5.3), after a bug

The program's window is a desktop (Electron) window, not a web page in a browser. Inside it `window.prompt()` does not exist: calling it throws "prompt() is not supported". Six buttons used it to ask for a reason or a temporary password, so clicking them silently did nothing (Reset password, Cancel bill, Cancel purchase, Cancel credit note, Reverse payment, Reject customer). The tests could not catch it because they do not click buttons.

## Decisions
- One reusable dialog, `askText(label, options)` in `src/renderer/ui.tsx`, rendered by `<AskHost />` in the main frame. It resolves to the typed text, or to null if cancelled; the confirm button stays disabled until something is typed; Enter confirms and Escape cancels.
- `window.confirm()` is available in the desktop window and is still used for simple yes/no questions.
- An ESLint rule (`no-restricted-properties`) fails the build if `window.prompt` is used again in `src/renderer`.
- How it was verified: the built window was loaded in Electron with a stub in place of the program, the Users screen opened, Reset password clicked, text typed and confirmed, and the call that reached the program was checked (and that Cancel makes no call).
