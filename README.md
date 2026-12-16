# n8n-nodes-paperoffice

> **PaperOffice AI** is an AI document management system (DMS) with intelligent document processing (IDP), AI-OCR, redaction, e-invoice checks (XRechnung, ZUGFeRD) and a hosted MCP server for Claude, ChatGPT, Cursor and Grok. Website: [paperoffice.ai](https://paperoffice.ai)

n8n community nodes for [PaperOffice AI](https://paperoffice.ai/en/): archive documents, extract invoice data, redact PDFs, search your document archive and send documents to a human reviewer, from any n8n workflow.

- [Installation](#installation)
- [Credentials](#credentials)
- [Operations](#operations)
- [Trigger](#trigger)
- [Plans](#plans)
- [Errors](#errors)
- [Limitations](#limitations)
- [Compatibility](#compatibility)
- [Resources](#resources)

## Installation

In n8n, open **Settings → Community Nodes → Install**, enter `@paperoffice-ai/n8n-nodes-paperoffice` and confirm. See the [n8n guide for community nodes](https://docs.n8n.io/integrations/community-nodes/installation/).

## Credentials

1. In PaperOffice AI, open **Account → API** ([app.paperoffice.ai/en/paperoffice-account/api](https://app.paperoffice.ai/en/paperoffice-account/api)) and create a **User token** (`po_ut_…`). A Group token (`po_gt_…`) or Secret key (`po_sk_…`) works as well. Publishable keys (`po_pk_…`) do not work.
2. In n8n, create a **PaperOffice AI API** credential and paste the token. n8n tests the key when you save it.

The key is sent only to `https://api.paperoffice.ai`. Download links that point to another host are refused.

## Operations

### Document
| Operation | What it does |
|---|---|
| Upload | Stores a binary file in a workspace. Optional AI-DMS analysis after upload. |
| Upload From URL | Stores a file from a public HTTPS URL. |
| Get | Returns the details of a document. |
| Get Text | Returns the OCR text of a document or of one page. |
| Download | Returns the stored file as binary data. |
| Search | Full-text, hybrid or semantic search in a workspace. |
| Add Tag | Adds a tag to a document. |
| Check Duplicates | Finds documents that may be duplicates. |

### Document AI
| Operation | What it does |
|---|---|
| Extract Data | Reads structured data from a stored document or a binary file. **Invoice** returns invoice number, dates, supplier, VAT ID, net, VAT and total amounts, currency, IBAN, BIC, payment terms and line items. Purchase order, delivery note, receipt or a custom profile (for example `invoice:de:DE`) return all fields found. |
| Redact PDF | Blacks out or pseudonymizes personal data. Returns the redacted PDF as binary data, named `<file>_redacted.pdf`. Pseudonymize needs the Ultra model. |
| Get Job | Returns the status and result of a job that was started without waiting. |

Extract Data and Redact PDF wait for the result by default (up to 5 minutes, adjustable). Most results arrive in the first answer. For long jobs the node checks the status at growing intervals. If you switch **Wait for Result** off, the node returns the job ID and you can use **Get Job** later.

### Human Review
| Operation | What it does |
|---|---|
| Queue Document | Sends a document to a human review (HITL) agent. Reviewers, review fields and the four-eyes rule are set in the agent in PaperOffice AI. |
| Get Many Agents | Lists your review agents. |

The reviewers' decision is sent by PaperOffice AI as a signed webhook. Ready-made workflows that verify the signature and act on the decision are in [paperoffice-ai/n8n-workflows](https://github.com/paperoffice-ai/n8n-workflows).

### Workspace
| Operation | What it does |
|---|---|
| Get Many | Lists your workspaces. |

### Apps (since 0.3.0)
| Resource | Operations |
|---|---|
| Analytics | Get Report (overview, financial summary or trends) |
| Appointment (since 0.3.2) | Create, Cancel, Reschedule, Confirm, Update, Get, Get Many, Get Available Times, Get Meeting Types |
| Capture | Get Import Status |
| Compliance | Generate Data Processing Agreement (PDF), Generate TOM Document (PDF), Export Workflow Audit Log, Find Certificates |
| Contact (CRM) | Update Contact, Update Company, Create Activity, Create Lead, Convert Lead, Create Deal, Find Contact or Company |
| Form | Submit, Create, Duplicate, Find Form |
| Helpdesk | Create Ticket, Send Reply, Add Internal Note, Update Ticket Status, Update Ticket Priority, Assign Ticket, Create End Customer, Find Tickets, Find End Customers |
| Invoice | Search |

Imports need a paid plan (Starter or higher). Leads and deals require Sales Lite in the CRM settings. While the helpdesk is in maintenance, helpdesk calls fail with HTTP 503; try again later. Appointments need the PaperOffice AI booking page, which is not yet available for every account.

## Trigger

**PaperOffice AI Trigger** starts a workflow when a new document arrives in a workspace (polling). The first poll after activation only remembers the newest document; later polls return the documents added since then, oldest first.

Since 0.3.0 the trigger has an **Event** field. New Document stays the default, so existing workflows keep working. More events: New Inbound Mail Receipt, Import Completed, New Invoice, Updated Invoice, New Compliance Document, New Ticket, Updated Ticket, New or Updated Contact, New or Updated Company, New Overdue Invoice, New Document Change, New Form Submission and, since 0.3.2, New Booking, Booking Cancelled and Booking Rescheduled. Each poll sends one request; items already reported are skipped.

## Conversation Trigger

**PaperOffice AI Conversation Trigger** starts a workflow when a Conversation AI call or chat starts or ends. Choose the event (New Conversation or Conversation Ended), and optionally the agent IDs (`pa_…`, from Conversation AI) and the channel. When the workflow is activated, the node subscribes to the event in PaperOffice AI; when it is deactivated, the subscription is removed. Every request is signed (`X-PaperOffice-Signature`, HMAC-SHA256 with a secret per subscription); requests with a wrong signature are rejected.

Fields: conversation ID, agent ID and name, channel, direction, language, country, city, contact (phone, email, name, company, recognized, contact ID), start time and whether it was a test conversation. Conversation Ended also gives end time, duration in seconds, outcome, ended by, summary and transcript URL.

## Plans

No specific plan is required, with two exceptions: imports (Capture) need Starter or higher, and leads and deals need Sales Lite in the CRM settings.

## Errors

- **HTTP 429:** if PaperOffice AI asks to wait at most 120 seconds (`Retry-After`), the node waits and sends the request once more. A longer or missing wait, or a second 429, stops the step with a message: the account may have no credits left, or the IP address may be temporarily blocked. The trigger never resends within a poll; the next poll tries again.
- **HTTP 402:** the step stops with a fixed message to check the plan in PaperOffice AI.

## Limitations

- Files are uploaded in one request; very large files may hit the upload limit of your plan.
- Search finds documents uploaded seconds before only after indexing.
- Extract Data returns fields of the page with the most extracted fields. Multi-document PDFs should be split first (PaperOffice AI split, see the AP inbox workflow in the repository above).
- Queue Document needs an existing review agent in PaperOffice AI (Workflow AI → HITL agents).

## Compatibility

Built and tested with n8n 1.x and 2.x (node API version 1). No runtime dependencies.

## Resources

- [PaperOffice AI API reference for AI coding agents (llms.txt)](https://api.paperoffice.ai/latest/docs/llms.txt)
- [OpenAPI description](https://api.paperoffice.ai/latest/docs/openapi.json)
- [Ready-made n8n workflows](https://github.com/paperoffice-ai/n8n-workflows)
- [n8n community nodes documentation](https://docs.n8n.io/integrations/#community-nodes)

## License

[MIT](LICENSE)
