# Mow & Glow development handoff

## Jobs, billing and recurrence preview

The local branch `feat/jobs-invoicing-recurring-preview` combines current `main` at `1df4212` with the existing workflow review at `10c65f6`. Run the demo with both public Supabase variables unset. The demo uses fictional customers and records. See the chat handoff for the owner-only preview URL.

- Open Job Requests in the office demo. On Demo unscheduled customer, choose **Create invoice**, enter a price and save. Return to the request and use **Open invoice**. Close the request and repeat from **Closed**. The accepted mowing quote in Quotes has a separate billing path.
- Open `/?demo=field&view=jobs` at phone width. Complete **Demo regular mow** and check **History** and **Upcoming**. In the same browser tab, switch to `/?demo=populated&view=jobs`. Find the completed visit and create or reopen its draft with the office permissions.
- In the office demo, open the **Demo regular mow** job details and expand **Recurring service**. Change the booked date using **This visit** and compare its next Friday with the original appointment. Use **Future visits** to move the series from the chosen appointment. Completed and cancelled history stays available.
- Settings shows the demo business as unregistered for GST. The standard invoice uses the Invoice heading and zero GST. A registered tenant uses its configured rate for new or edited drafts.

The six-week window fills on recurrence setup, completion, future rescheduling and the first authenticated Jobs, Today or Schedule view opened in a session. It can skip elapsed slots that were never booked. A single-visit calendar clear or cancellation keeps its slot and record. Series crew defaults come from the assignments at setup. The initial service scope is copied into each new visit. An existing chain is adopted only when its recorded identity, slot dates and rule agree. Ambiguous chains retain the existing completion path and require review before future-visit edits.

Monthly billing is pending because no reliable monthly billing configuration exists in the app. The scheduling cadence called Monthly is independent of billing. Monthly invoice generation awaits that configuration. The review needs a physical iPhone and VoiceOver pass.

The demo build, lint, type check, 157 unit tests, 26 Chromium workflows and 7 emulated mobile WebKit workflows passed. The Jobs screens passed axe checks at 320, 390 and 1280 CSS pixels. Database verification used synthetic tenants in disposable PostgreSQL with Supabase Auth and PostgREST. The fresh and legacy migration suites, competing invoice writes, recurring completion races, rollback and three signed-in browser workflows passed. The full Supabase CLI stack hit the environment disk limit, so the checks used the separate local components. Full Storage service checks remain pending.

## Previous Windows review

`C:\Users\DeV OP\.codex\worktrees\mg-workflow-demo\MG-Webapp` on `feat/mg-workflow-review`. The workflow implementation under review is `41131d1`. The primary `MG-Webapp` checkout on `chore/takeover-setup` owns the shared Git metadata. Keep it in place.

The old demo checkout was retired after archiving 77 files and preserving their Git versions in `feat/mg-workflow-demo` at `cec896d`. Its archive, comparison ledger and cleanup measurements are in the project-level `phase-evidence` directory. Cleanup removed 1,923,164,873 logical bytes of generated files. Free space increased by 2,503,966,720 bytes during the cleanup window.

## Operator walkthrough

Open the [populated synthetic preview](http://127.0.0.1:3003/?demo=populated) on the Windows host. Open the [technician preview](http://127.0.0.1:3003/?demo=field) to check the field navigation. Demo changes remain in the browser tab.

- **Invoice completed work.** Open Invoices and create an invoice. Choose a client or add a name-only client, then enter dates, scope and line items. Save the draft, reopen it to review its values, and issue it when ready. A request, quote or scheduled visit is optional. Mark an invoice as sent only after actual delivery.
- **Book or quote work.** Start a direct job from Schedule and choose the client and service address. To quote that visit, open the job and choose Create quote. The draft inherits the client and service site. Reopen the job to find the saved quote. When the quote is accepted, follow it to the invoice. If an accepted revision refers to a visit already billed, open that visit's existing invoice.
- **Record money received.** Open the issued invoice and use Record payment. Enter the actual amount, payment date and method. Reopen the invoice and confirm the ledger and remaining balance before collecting the remainder. For an erroneous receipt, use the linked payment correction with a reason.
- **Correct an issued document.** Use the linked replacement flow for eligible issued invoices without payment history. Review the replacement before issuing it and keep the original in the history. Paid-document content correction stays restricted pending accounting policy.

## Candidate checks

The release review caught three billing issues. The candidate rounds each quote line the same way as PostgreSQL, reads beyond the first page of financial rows, and checks the reviewed quote version on a status change. Lint, type checking, 154 unit tests, all 22 Chromium demo tests and the production build passed. Runtime and full npm audits both returned zero findings after updating transitive development tooling. The independent review also tightened the proposed Supabase denial assertions. The Windows host cannot run the pinned local Supabase CLI without a container runtime.

The iPhone 12 mini reached the Wi-Fi demo. Its user reported a squeezed layout. The update keeps the menu, alerts and Quick Create together, wraps the full business name, and removes the closed menu's visible shadow. WebKit checks passed at 320, 375 and 390 px. The synthetic quote and payment flows also passed in WebKit on the Wi-Fi HTTP address. Physical acceptance of the revised layout and VoiceOver remain open.

## What remains

Use [the release checklist](RELEASE_CHECKLIST.md) for verification, migration order and recovery. Start the full-stack suite on disposable Docker or Podman as described in [the environment contract](ENVIRONMENT.md). Then complete authenticated browser workflows, CSP reports, iPhone and VoiceOver acceptance, and restore or forward recovery rehearsal. Production deployment and hosted migrations await separate authorization.

The earlier takeover evidence and implementation history are available in Git, including the handoff at `41131d1`.
