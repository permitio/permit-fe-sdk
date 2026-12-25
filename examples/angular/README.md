# Angular permissions with CASL

Use a test project with users `alice` and `bob`. Allow one of them to `edit` a `document`
in the default tenant. Set `PERMIT_API_KEY` only in the server terminal.

From the repository root run the [setup steps](../../CONTRIBUTING.md), then `pnpm build`.
Start `pnpm --dir demo_server server` in the server terminal. In a second terminal run
`pnpm --dir examples angular` and visit <http://localhost:3000>. Run one example at a time.

Choose each user and then sign out. The edit control appears only after an explicit grant.
Switching users clears the previous client's permissions. Stop the demo server and switch
users to check that a failed load hides the control.

This demo uses a user selector for local testing. In a real application authenticate each
request and enforce authorization again on the backend.
