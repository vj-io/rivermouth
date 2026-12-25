# User journeys and workflows

Diagrams are Mermaid and render on GitHub. Their sources are also saved one per file in `diagrams/mermaid/` for pasting into any Mermaid editor. The system architecture is drawn separately in `diagrams/architecture.png`.

## 1. The core loop

```mermaid
flowchart LR
    S["SENSE<br/>sensors + emails"] --> C["CORROBORATE<br/>weather, network trace,<br/>public record"]
    C --> A["ADVOCATE<br/>reply to reporter,<br/>draft complaint"]
    A --> G{"Guardian<br/>approves?"}
    G -- yes --> P["PERSIST<br/>send, follow up,<br/>escalate"]
    G -- edits --> A
    G -- no --> X["Discard,<br/>note why"]
    P --> R["REMEMBER<br/>ledger + memory"]
    R --> S
    P --> W["WARN<br/>downstream bodies"]
```

## 2. Journey: a resident reports something

Maya walks the towpath, sees foam below a pipe, takes a photo and emails the river.

```mermaid
sequenceDiagram
    autonumber
    actor Maya as Reporter
    participant AB as Agentboxd inbox
    participant RM as Rivermouth
    participant Data as USGS / NLDI / ECHO / weather
    actor Guard as Guardian
    participant Reg as Regulator (sandbox in demo)

    Maya->>AB: Email with photo to the river
    AB->>RM: Webhook message.received (signed)
    RM->>RM: Verify signature, store once, acknowledge
    RM->>RM: Triage: category, emergency, missing details, injection check
    RM->>Data: Conditions, series, rain, upstream dischargers, records
    Data-->>RM: Readings and records with source links
    RM->>RM: Findings (validated), decide: reply only or open case
    RM->>AB: Reply to Maya only (recipient resolved from envelope)
    AB-->>Maya: "Here is what I checked and found. A guardian will review."
    RM->>Guard: Draft complaint in the approval queue
    Guard->>RM: Edit, approve and send (content hash recorded)
    RM->>AB: Send to registry contact (sandbox while not live)
    AB-->>Reg: Complaint with sources and case link
    Reg-->>AB: Reply
    AB->>RM: Webhook
    RM->>RM: Classify reply, update case and public ledger
    RM-->>Maya: Optional update when there is a substantive answer
```

What Maya experiences: one email out, one helpful answer back in minutes, a link she can check later. She never fills in a form or learns an agency's name.

Variations handled:

| Situation | Behaviour |
|---|---|
| No location or time in the report | The reply asks for exactly those; the case waits |
| It is plainly weather | The reply explains kindly, with the flow and rain numbers; no case |
| It sounds like an emergency | The first line of the reply is the 911 / National Response Center text; the guardian is alerted at once |
| It is a question ("can I paddle Saturday?") | Readings and a pointer to official advisories; never a safety guarantee |
| It is a note of thanks | A short, warm reply; nothing else |
| It is a prompt-injection attempt | Classified, logged, shown to the guardian; no reply, no action |
| The sender is a robot or a list | No reply |

## 3. Journey: the guardian's ten minutes

Sam volunteers for a watershed group and checks the desk once a day.

1. Opens `/guardian`. Two drafts wait. Each shows the letter, its recipients (with the note that they come from the registry), the findings, and the sources.
2. Reads the first. Tightens one sentence. Clicks **Approve and send**. The system records the hash of what Sam approved and sends exactly that.
3. Ticks **Pre-approve nudges on this case**. From now on, day-3 and day-7 follow-ups to the same recipients in the same thread go without another click.
4. Discards the second draft with a reason: the report was a duplicate. The reason is kept on the ledger.
5. Sees one case in **Responded**: the regulator sent a substantive reply. Sam reads it and marks the case resolved, or writes back.
6. Glances at the meters: 14 of 60 automatic replies used today, model spend within budget, outbound mail on.

## 4. Case lifecycle

```mermaid
stateDiagram-v2
    [*] --> draft: findings recommend a case
    draft --> awaiting_approval: complaint drafted
    awaiting_approval --> sent: guardian approves
    awaiting_approval --> closed: guardian discards
    sent --> acknowledged: human acknowledgment or referral
    sent --> responded: substantive reply or closure notice
    acknowledged --> responded: substantive reply or closure notice
    responded --> resolved: guardian accepts the answer
    responded --> sent: guardian writes back
    sent --> closed: guardian closes
    resolved --> [*]
    closed --> [*]
```

The follow-up ladder runs while a case is `sent` or `acknowledged`. An acknowledgment pauses it for seven days; the case stays `acknowledged` and the ladder then resumes.

## 5. The follow-up ladder

Implemented and tested in `06_starter_kit/src/lib/followup.ts`.

```mermaid
flowchart TD
    T["Each scheduler tick, for each open case"] --> Q1{"Substantive or<br/>closing reply since<br/>our last message?"}
    Q1 -- yes --> GR["Hand to guardian"]
    Q1 -- no --> Q2{"Human acknowledgment<br/>or referral in the<br/>last 7 days?"}
    Q2 -- yes --> HOLD["Hold"]
    Q2 -- no --> Q3{"30 days since sending<br/>and not yet flagged?"}
    Q3 -- yes --> STALE["Mark ledger:<br/>unanswered"]
    Q3 -- no --> Q4{"Wrote in the<br/>last 24 h?"}
    Q4 -- yes --> HOLD
    Q4 -- no --> Q5{"Nudge due?<br/>day 3, day 7"}
    Q5 -- yes --> N["Draft nudge<br/>(same thread, same recipients)"]
    N --> Q6{"Nudges pre-approved<br/>for this case?"}
    Q6 -- yes --> SEND["Send"]
    Q6 -- no --> APP["Guardian approval"]
    Q5 -- no --> Q7{"Escalation due?<br/>day 14, day 28"}
    Q7 -- yes --> E["Draft escalation<br/>to next registry rung"]
    E --> APP
    Q7 -- no --> HOLD
```

| Day | With no substantive answer |
|---|---|
| 0 | Complaint sent after approval |
| 3 | Nudge 1 |
| 7 | Nudge 2 |
| 14 | Escalation to the next rung proposed (always needs approval) |
| 28 | Second escalation proposed |
| 30 | Public ledger marked "unanswered for 30 days" |

A machine auto-receipt does not pause the ladder. A human acknowledgment or referral pauses it for seven days.

## 6. Workflow: a sensor anomaly

```mermaid
flowchart TD
    P["Poll USGS every 15 min"] --> F{"Sensor fault?<br/>flat-line, stale,<br/>impossible values"}
    F -- yes --> FS["Mark suspect.<br/>No alarm"]
    F -- no --> D{"Anomaly?<br/>robust z >= 4 for 45 min,<br/>or screening threshold"}
    D -- no --> P
    D -- yes --> W["Context: discharge vs 7-day median,<br/>6 h rise, 24 h rain"]
    W --> L{"Label"}
    L -- "storm-explained" --> LOG["Log on river page.<br/>No case"]
    L -- "possible road salt /<br/>storm-associated" --> REV["Flag for guardian review"]
    L -- "unexplained" --> INV["Investigate with tools"]
    INV --> CASE["Open case,<br/>draft complaint"]
    REV --> A2A["Alert downstream bodies"]
    INV --> A2A
```

## 7. Workflow: one water body warns another

```mermaid
sequenceDiagram
    participant Cuy as Cuyahoga agent
    participant AB as Agentboxd
    participant Erie as Lake Erie agent
    actor G as Lake Erie guardian

    Cuy->>Cuy: Unexplained turbidity event at the Independence gauge
    Cuy->>AB: send(type "event", data rivermouth.a2a/v1) to registry downstream inboxes
    AB->>Erie: Native agent copy, sender verified
    Erie->>Erie: Check agent.verified, sender is a registered body, schema valid
    alt all three hold
        Erie->>Erie: Record alert, raise watch state until the arrival window passes
        Erie->>G: Alert on the desk and the network page
    else any check fails
        Erie->>Erie: Reject, log, show on the guardian desk
    end
```

The payload is data, never instruction. A water body cannot make another send mail, change a recipient or open a case. It can only raise the receiver's attention.

## 8. What "done" looks like in the demo

A viewer sees, in order: an email sent to a river from a phone; a reply with real readings; a case page with evidence; a guardian approving a letter; a regulator's answer being classified; a nudge firing on day 3 under the demo-clock banner; a replayed real event being labelled by weather; and a lake being warned by its river.
