# Changelog

## 0.3.3

- Same features as 0.3.2. Published from GitHub Actions with npm provenance; the source for 0.3.0 to 0.3.2 (including the Conversation Trigger node) is now in the repository and the release is tagged.

## 0.3.2

- **PaperOffice AI** node, new resource **Appointment** (booking page / calendar): Create, Cancel, Reschedule, Confirm, Update, Get, Get Many (by guest email, meeting type or status), Get Available Times and Get Meeting Types. The meeting type is a dropdown (the list uses no credits). Bookings are returned without the guest's manage token.
- **PaperOffice AI Trigger**: three new events New Booking, Booking Cancelled and Booking Rescheduled (each move is reported once). The events look from yesterday up to 60 days ahead.
- The booking page is not yet available for every account; the node shows a notice and the API answers with an error where it is missing.

## 0.3.1

- HTTP 403: when PaperOffice AI names a reason other than the API key (for example a plan, a feature that is turned off, or missing access to a module), the error now shows that message and its error code. The hint to create a new User token appears only for 401, for 403 without a code, and for key-related codes.
- Form → Create: each field is sent with `name`, as PaperOffice AI requires (error INVALID_FIELDS before). A field written with `key` instead of `name` is accepted and sent as `name`. The help text now shows the correct format.

## 0.3.0

- **PaperOffice AI** node, new resources from the PaperOffice AI apps: Capture (import status), Invoice (search), Compliance (DPA and TOM as PDF, workflow audit log, certificates), Helpdesk (tickets, replies, notes, status, priority, assignee, end customers), Contact (CRM: update contact or company, activities, leads, deals, search), Analytics (reports) and Form (submit, create, duplicate, find). 27 operations; every field has a help text.
- **PaperOffice AI Trigger**: new Event field with 12 more events (mail receipts, completed imports, new and updated invoices, compliance documents, new and updated tickets, contacts, companies, overdue invoices, document changes, form submissions). New Document stays the default; existing workflows are unchanged.
- HTTP 429: one resend after a `Retry-After` of at most 120 seconds; otherwise a clear error (no credits left or IP temporarily blocked). Polls never resend.
- HTTP 402: fixed plan message instead of the server text.
- Form ID is a plain field (no dropdown), so opening a form step never uses credits; use Find Form to look up an ID.

## 0.2.0

- New node **PaperOffice AI Conversation Trigger**: starts a workflow when a Conversation AI call or chat starts (New Conversation) or ends (Conversation Ended, with outcome, duration and, when available, a summary). Every event says whether it was a test conversation. Optional filters: agent IDs and channel (phone, web chat, SMS). Each subscription gets its own secret; the node checks the `X-PaperOffice-Signature` of every request and rejects unsigned requests.

## 0.1.2

- README and notices: plain billing note instead of cost details.

## 0.1.1

- README: removed the sentence about where document processing runs.

## 0.1.0

- First release.
- Node **PaperOffice AI**: documents (upload, upload from URL, get, get text, download, search, add tag, check duplicates), document AI (extract data, redact PDF, get job), human review (queue document, get agents), workspaces (get many).
- Node **PaperOffice AI Trigger**: new document in a workspace (polling).
- Credential **PaperOffice AI API** (User token, Group token or Secret key).
