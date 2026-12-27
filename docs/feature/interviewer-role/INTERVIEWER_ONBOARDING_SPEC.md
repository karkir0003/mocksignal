# ERD: Interviewer Onboarding & Approval (Part 2)

**Tracking:** Part 2 of [Issue #23](https://github.com/karkir0003/mocksignal/issues/23) · Spec: [#128](https://github.com/karkir0003/mocksignal/issues/128) · Implementation: [#26](https://github.com/karkir0003/mocksignal/issues/26) · Builds on: `INTERVIEWER_ROLE_SERVER_SPEC.md` (`set_user_role`, `role_change_audit`, `PATCH /api/v1/users/:id/role`), `API_INTERNALIZATION_SPEC.md` (`#60`, `#61`)

## 1. Problem Statement

`INTERVIEWER_ROLE_SERVER_SPEC.md` (Part 1) introduced the `interviewer` role, RLS policies, `role_change_audit`, and `set_user_role` on the backend, but:

* **No intake path:** Candidates cannot apply in-app to become interviewers.
* **No Mission Control UI:** Admins have no user directory or approval queue wired up to `PATCH /api/v1/users/:id/role`.
* **No interviewer record:** There is nowhere to look up what we know about an interviewer, such as their background and tracks.
* **No status notification or support loop:** Approved, denied, or demoted users are not told about the decision or how to follow up.

**In Scope:**
* Data model to store interviewers profile
* In-app intake banner to sign up as interviewer
* Moderation control for admins to accept/deny requests to become an interviewer
* Communicating via the MockSignal support email

**Out of scope:** 
* Per-interviewer payouts
* Reviewing custom questions proposed by interviewers (tracked in existing GitHub issue).

## 2. Value Proposition

* **One place for each fact:** `profiles.role` decides what a user **can do**. `public.interviewers` holds what we know about the interviewers on the platform: seniority, interviewing experience, tracks, source, status, and who reviewed them.

* **The two always agree:** Every role change writes both the role and updates the interviewers table in one transaction (section 5.2), and a data quality check catches changes made any other way (section 5.3).

* **Self-serve intake without privilege escalation:** Applicants can only create a `pending` application. Promotions always go through the admin-only `set_user_role` guardrails (verified email, audit log, no-op safety) for quality control.

* **Clear communication loop:** Decisions are communicated via the centralized support email.


## 3. Challenges to Value Proposition

* **Two tables staying in sync:** `set_user_role` does not know about `interviewers` today. It must update both, or a demotion through the existing endpoint would leave the record `approved`.

* **Verified email prerequisite:** `set_user_role` refuses to promote an unverified user (`42501`). Applications are only accepted from verified emails, because the API refuses unverified users. **Make Interviewer** can target anyone, though, and the app cannot show an admin whether someone else is verified today, so the user list must return it.

* **Emails can fail:** A failed email must never undo a role change. The result is recorded so an admin can resend it.

* **Report emails:** Interviewers can send a report to any address from the MockSignal domain, with no cap. This is accepted for now because we expect few interviewers and approve each one. Revisit once we see usage patterns.

## 4. High-Level Approach

### Architecture & Integration with Part 1

```mermaid
flowchart LR
    C["Candidate (Banner + Modal)"] -->|"POST /interviewers"| W["Cloudflare Worker (/api/v1/*)"]
    A["Admin Mission Control"] -->|"Approve / Deny"| W
    A -->|"Make Interviewer / Demote"| W
    W -->|"RPC"| APP["apply_as_interviewer"]
    W -->|"RPC"| RPC["approve_interviewer"]
    W -->|"RPC"| SUR["set_user_role"]
    APP -->|"Insert pending"| IP[("public.interviewers")]
    RPC -->|"Deny: sets status"| IP
    RPC -->|"Approve: delegates"| SUR
    SUR -->|"Sets role"| P[("public.profiles")]
    SUR -->|"Sets status"| IP
    SUR -->|"Appends row"| AUD[("public.role_change_audit")]
    W -->|"After the change is saved"| E["Resend"] -->|"Decision email"| U["Applicant"]
    U -.->|"Reply"| S["Support inbox"]
```

### Security & Access Layers

1. **Table (`public.interviewers`):** Users can read their own row and admins can read all rows. Nobody writes to the table directly; every write goes through a function.

2. **Role changes (Part 1):** `set_user_role` remains the only way to change a role, so the audit log, verified email check, and admin guards stay in one place.

3. **Worker (`/api/v1/*`):** `requireAuth` on every endpoint, `canManageRoles` on admin endpoints, and `private, no-store` responses.

4. **Emails:** Sent after the change is saved, and only if something changed.

### Phased Rollout

1. **Phase 1 (Database):** Table, functions, updated `set_user_role`, backfill, and data quality check.
2. **Phase 2 (Admin Mission Control):** User list, row actions, and decision emails.
3. **Phase 3 (Candidate Intake):** Banner, modal, and status messages. Ships last, so there is always someone able to review what comes in.

## 5. Detailed Design

### 5.1 Database Schema (`public.interviewers`)

```sql
create type public.interviewer_status as enum ('pending', 'approved', 'denied', 'revoked');
-- Intake source for where an interviewer came from
create type public.interviewer_source as enum ('in_app_banner', 'admin_manual');
-- Answers to the application questions (section 5.7)
create type public.interviewer_seniority as enum ('junior', 'mid', 'senior', 'staff_principal', 'engineering_manager');
create type public.interviewing_experience as enum ('none', 'informal', 'light', 'regular', 'extensive');

create table public.interviewers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  status public.interviewer_status not null default 'pending',
  -- How they first came in. This is useful for analysis
  source public.interviewer_source not null,
  -- Application answers. Empty when an admin adds someone directly.
  seniority public.interviewer_seniority,
  experience public.interviewing_experience,
  tracks text[] not null default '{}',                  -- interview_types slugs, e.g. {dsa,system_design}
  -- Latest decision (role changes are also in public.role_change_audit)
  reviewed_by uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz,
  review_reason text check (char_length(review_reason) <= 500),  -- latest reason, whatever the decision
  -- Result of the latest decision email
  notification_status text not null default 'none' check (notification_status in ('none', 'sent', 'failed')),
  notified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index idx_interviewers_status on public.interviewers(status);

create function public.handle_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger trg_interviewers_updated_at
before update on public.interviewers
for each row execute function public.handle_updated_at();

-- New tables are open to every API role by default, so close it and allow reads only
alter table public.interviewers enable row level security;
revoke all on public.interviewers from public, anon, authenticated, service_role;
grant select on public.interviewers to authenticated;

create policy "Users can view own interviewer record"
on public.interviewers for select to authenticated
using (user_id = (select auth.uid()));

create policy "Admins can view all interviewer records"
on public.interviewers for select to authenticated
using (public.is_admin());
```

### 5.2 Functions

All of them are `SECURITY DEFINER` with an empty `search_path`, and only `authenticated` can execute them.

**`apply_as_interviewer`** creates the caller's own application. It takes only the three answers, so an applicant cannot set the status, source, or review fields.

```sql
create function public.apply_as_interviewer(
  p_seniority public.interviewer_seniority,
  p_experience public.interviewing_experience,
  p_tracks text[]
)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (
    select 1 from public.profiles p join auth.users u on u.id = p.id
    where p.id = auth.uid() and p.role = 'candidate' and u.email_confirmed_at is not null
  ) then
    raise exception 'Forbidden: only candidates with a verified email can apply' using errcode = '42501';
  end if;

  if p_seniority is null or p_experience is null then
    raise exception 'Seniority and interviewing experience are required' using errcode = '22023';
  end if;

  if coalesce(cardinality(p_tracks), 0) = 0 or exists (
    select 1 from unnest(p_tracks) as t(slug)
    where not exists (select 1 from public.interview_types it where it.slug = t.slug and it.is_active)
  ) then
    raise exception 'Choose at least one valid track' using errcode = '22023';
  end if;

  insert into public.interviewers (user_id, source, seniority, experience, tracks)
  values (auth.uid(), 'in_app_banner', p_seniority, p_experience, array(select distinct unnest(p_tracks)))
  on conflict (user_id) do nothing;

  if not found then
    raise exception 'You have already applied' using errcode = 'PT409';
  end if;
end;
$$;
```

**Adding a campaign later:** Add the value in its own migration (`alter type public.interviewer_source add value '...'`), because Postgres cannot use a new enum value in the transaction that adds it. `apply_as_interviewer` always records `in_app_banner` for now. The first campaign also needs a `p_source` parameter, which must refuse `admin_manual`.

**`set_user_role`** (existing) also requires a reason now, for promoting and demoting, and gains one step. In a new migration, recreate it with this block after the `role_change_audit` insert. If any write fails, none of them are saved.

```sql
  -- Keep the interviewer record in step with the role
  if p_role = 'interviewer' then
    insert into public.interviewers (user_id, status, source, reviewed_by, reviewed_at, review_reason)
    values (p_user_id, 'approved', 'admin_manual', auth.uid(), now(), nullif(trim(p_reason), ''))
    on conflict (user_id) do update
      set status = 'approved', reviewed_by = auth.uid(), reviewed_at = now(),
          review_reason = excluded.review_reason,
          notification_status = 'none', notified_at = null;
  else
    update public.interviewers
    set status = 'revoked', reviewed_by = auth.uid(), reviewed_at = now(),
        review_reason = nullif(trim(p_reason), ''),
        notification_status = 'none', notified_at = null
    where user_id = p_user_id and status = 'approved';
  end if;
```

**`approve_interviewer`** records a decision on an application. Every decision requires a reason. Approving delegates to `set_user_role`. Denying never touches the role. Someone who never applied gets a `404`; adding them directly is what `set_user_role` is for.

```sql
create function public.approve_interviewer(
  p_user_id uuid,
  p_decision public.interviewer_status,
  p_reason text default null
)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_status public.interviewer_status;
begin
  if not public.is_admin() then
    raise exception 'Forbidden: only admins can review interviewers' using errcode = '42501';
  end if;

  if p_decision is null or p_decision not in ('approved', 'denied') then
    raise exception 'Invalid decision: must be approved or denied' using errcode = '22023';
  end if;

  if nullif(trim(p_reason), '') is null then
    raise exception 'A reason is required' using errcode = '22023';
  end if;

  if not exists (select 1 from public.interviewers where user_id = p_user_id) then
    raise exception 'No application found' using errcode = 'PT404';
  end if;

  if p_decision = 'approved' then
    return public.set_user_role(p_user_id, 'interviewer', p_reason);
  end if;

  -- Only one of two simultaneous requests can match a pending row
  update public.interviewers
  set status = 'denied', review_reason = trim(p_reason),
      reviewed_by = auth.uid(), reviewed_at = now()
  where user_id = p_user_id and status = 'pending';

  if found then
    return jsonb_build_object('user_id', p_user_id, 'changed', true);
  end if;

  -- Not pending: repeating a denial changes nothing, anything else is refused
  select status into v_status from public.interviewers where user_id = p_user_id;
  if v_status = 'denied' then
    return jsonb_build_object('user_id', p_user_id, 'changed', false);
  end if;
  raise exception 'There is no pending application to deny' using errcode = 'PT409';
end;
$$;
```

**Function access** is set in the same migration, because new functions are open to every API role by default:

```sql
revoke all on function
  public.apply_as_interviewer(public.interviewer_seniority, public.interviewing_experience, text[]),
  public.approve_interviewer(uuid, public.interviewer_status, text)
from public, anon, service_role;

grant execute on function
  public.apply_as_interviewer(public.interviewer_seniority, public.interviewing_experience, text[]),
  public.approve_interviewer(uuid, public.interviewer_status, text)
to authenticated;
```

Do the same for the two functions below. `set_user_role` keeps its existing access, as long as it is recreated with `create or replace` and the same parameters.

Three smaller admin-only functions support the UI:

* **`list_users(p_filter, p_search, p_limit, p_offset)`** returns each user's email, name, role, **whether their email is verified**, and interviewer record. The name comes from their account, or else from their scorecards. A function is needed because `email_confirmed_at` lives in `auth.users`.
* **`record_interviewer_notification(p_user_id, p_status)`** saves whether the decision email was `sent` or `failed`.
* **`get_interviewer_contact(p_user_id)`** returns what the email needs: address, name, status, reason, and the result of the last email.

### 5.3 Backfill & Data Quality Check

The migration creates a record for anyone who is already an interviewer:

```sql
insert into public.interviewers (user_id, status, source)
select id, 'approved', 'admin_manual' from public.profiles where role = 'interviewer'
on conflict (user_id) do nothing;
```

This query lists every user whose role and record disagree. **It should always return no rows:**

```sql
select p.id, p.role, i.status
from public.profiles p
left join public.interviewers i on i.user_id = p.id
where (p.role = 'interviewer' and i.status is distinct from 'approved')
   or (p.role = 'candidate' and i.status = 'approved');
```

* **In CI:** The SQL tests run it after approving, denying, demoting, and reinstating someone.
* **In the migration:** Run it after the backfill and raise an exception if it finds a row.
* **In production:** Run it by hand after any manual change to either table. A scheduled check can come later if we need one.

### 5.4 API Endpoints (`/api/v1`)

| Endpoint | Who | What it does | Errors |
| :--- | :--- | :--- | :--- |
| `POST /interviewers` | Candidate | Submit an application (`201`) | `400` invalid, `403` not a verified candidate, `409` already applied |
| `GET /interviewers/me` | Signed in | Own `status` only, or `null` if there is no record, and `support_email`. Works for any role | |
| `GET /interview-types` *(exists)* | Signed in | Active interview types. Open to candidates, so the form can list them | |
| `GET /users?filter=&search=&limit=&offset=` | Admin | User list with `has_more`, plus the pending count | `400`, `403` |
| `PATCH /interviewers/:userId` | Admin | Approve or deny: `{ decision, reason }` | `400`, `403`, `404` no application, `409` nothing to deny |
| `PATCH /users/:id/role` *(exists)* | Admin | Make Interviewer or Demote. `reason` becomes required | `400` without a reason, otherwise unchanged |
| `POST /interviewers/:userId/notification` | Admin | Resend the latest decision email, only if it failed | `403`, `404`, `409` no failed email, `502` |

### 5.5 Decision Emails

* **When:** The Worker sends one after a decision, a direct promotion, or a demotion, and only if the function returned `changed: true`. A repeated click sends nothing. Both `PATCH` endpoints share one helper.
* **If it fails:** The decision stands. The Worker records `failed`, and Mission Control shows **Resend email**. It shows only for `failed`, so backfilled records (`none`) can never be emailed by accident. There is no queue or scheduled job.
* **Sender:** `RESEND_FROM_EMAIL`, with `Reply-To` set to `SUPPORT_EMAIL`. Neither address is written in code.
* **No support address set:** The emails still go out, without inviting a reply.
* **Simulated** when `RESEND_API_KEY` is unset, as reports are today. Nothing is recorded.
* **Applicant and admin text** (such as the denial reason) is escaped with `escapeHtml`.

| Email | Content |
| :--- | :--- |
| Approved | They can now run mock interviews, a link to `/grade` (campaign `interviewer_onboarding`), and a note to refresh MockSignal if it is already open |
| Denied | A polite note, the reason, and an invitation to reply for another look |
| Revoked | Access has ended, candidates can still open their past scorecards, and an invitation to reply. The admin's reason is not included. |

### 5.6 Admin "Mission Control" Page

* **URL:** `/users`, added to `ADMIN_TABS` with `requires: 'canManageRoles'`. The open filter stays in the URL (`/users?filter=pending`).
* **Filters:** `All Users`, `Pending` (with a count), `Interviewers`, `Denied` (`denied` and `revoked`). Searchable by name or email.
* **Each row shows:** role, with a note under it (how an interviewer joined, or where a candidate's application stands) and the latest reason, seniority, interviewing experience, the tracks they are interested in, and whether the email is verified. **Approve** and **Make Interviewer** are disabled for unverified users, with the reason shown.
* **Row Actions:**

| Current State | Action | Result |
| :--- | :--- | :--- |
| *(no record, `candidate`)* | **Make Interviewer** | `approved` with `source = 'admin_manual'`, role `interviewer` |
| `pending` | **Approve** | `approved`, role `interviewer` |
| `pending` | **Deny** | `denied`, role unchanged. The form says the applicant will see the reason. |
| `approved` | **Demote** | `revoked`, role `candidate`. Asks for confirmation. |
| `denied` / `revoked` | **Reinstate** | `approved`, role `interviewer`. The admin picks a common reason (denied by mistake, recommended by someone we trust, resolution by email) or chooses Other and writes one. |

* **Every action asks for a reason.** The server refuses a change without one.
* **Denied, then approved:** A denied applicant replies to the email and the conversation continues with support. If it becomes a yes, the admin uses **Reinstate**. The original `source` is kept, and `review_reason` becomes the new reason. Applicants cannot reapply in-app.
* **Admins** are listed without actions, because `set_user_role` refuses to change an admin.

### 5.7 Candidate Intake (Banner & Modal)

* **Where:** The banner and modal live on `/history` and at the top of the scorecard page (`/r/:token`). Scorecards are public, so signed-out visitors see the sign-in banner there instead, and it leads to `/history`. A scorecard does not show closed applications.
* **What shows** (only to candidates, and only once their role and record have loaded, so it never flashes for interviewers or admins):

| Record | What the candidate sees |
| :--- | :--- |
| *(none)* | *"Want to run mock interviews on MockSignal? Apply in 30 seconds."* On a scorecard: *"Give someone else feedback this useful. Run mock interviews on MockSignal. Apply in 30 seconds."* Opens the modal |
| `pending` | *"Interviewer application under review"* |
| `denied` / `revoked` | A subtle notice with a support email link |

* **Modal:** Three required questions, listed below.
* **Support link:** A small link to `SUPPORT_EMAIL` below the banner, whatever the status. The page gets the address from `GET /interviewers/me`.
* **Analytics:** `interviewer_banner_clicked`, `interviewer_application_submitted` (each with `intake_source`: `history` or `scorecard`), and `interviewer_application_reviewed` (`decision`). Never send names, emails, answers, or reasons.

#### Modal Questions

| Question | Input | Options (stored value) |
| :--- | :--- | :--- |
| What is your current seniority level? | Dropdown, required | Junior / Entry-Level (0–1 yrs) (`junior`)<br>Mid-Level (2–4 yrs) (`mid`)<br>Senior (5+ yrs) (`senior`)<br>Staff / Principal (`staff_principal`)<br>Engineering Manager (`engineering_manager`) |
| How much interviewing experience do you have? | Dropdown, required | None yet (first time interviewing) (`none`)<br>Peer / informal mocks only (`informal`)<br>Light company interviewing (1–5 interviews) (`light`)<br>Regular company interviewing (6–20 interviews) (`regular`)<br>Extensive interviewing (21+ interviews) (`extensive`) |
| Which interview types are you interested in running? | Multi-select, required, at least one | Active `interview_types`, by name (stored as slugs in `tracks`) |

The answers are for information only and visible only to the applicant and admins. They do not change what an interviewer can do: once approved, they can grade any track.

### 5.8 Privacy

* Only the applicant and admins can read an application. The modal says so.
* `review_reason` holds the reason for the latest decision, whatever it was. The person can read their own record, so admins should not write private notes there. Role changes also keep their reason in `role_change_audit`, which only admins can read.
* The record is deleted with the user's account. `role_change_audit` is kept, and holds only user IDs, roles, and the admin's reason.
* `yarn db:snapshot` copies applications into the local `supabase/seed.sql`, which must never be committed.

### 5.9 Tips

Every scorecard uses one Stripe link, whoever ran the interview. Tips support MockSignal, so the wording on scorecards and emails must not suggest that the money goes to the interviewer. The scorecard page already reads this way. The report email uses the same wording.

### 5.10 Verification Checklist

* **Sync:** Approve, demote, and reinstate each update the role and the record, through both `PATCH` endpoints. The data quality check returns no rows after each one.
* **All or nothing:** Approving an unverified user (`42501`) changes neither table.
* **Reasons:** Approve, deny, make interviewer, demote, and reinstate are all refused without a reason.
* **Deny:** Leaves the role alone, and cannot be used on an active interviewer.
* **Repeated clicks:** A second approve or deny returns `changed: false` and sends no email.
* **Reinstate:** Keeps `source`, and records the reason in both `review_reason` and the audit log.
* **No application:** Approving or denying someone who never applied returns `404` and changes nothing.
* **Tracks:** Duplicates are stored once.
* **Privilege escalation:** Applicants cannot write to the table directly, set review fields, see other applications, or call the admin functions.
* **Demotion:** Immediately removes `canGrade` and interviewer reads, and keeps past evaluations.
* **Emails:** A failed send keeps the decision, is marked `failed`, and can be resent.
* **Support round-trip:** Replies to a decision email reach the support inbox (routing already verified).

## 6. Tasks

Each task is one pull request, tracked under [#26](https://github.com/karkir0003/mocksignal/issues/26). They are listed in build order.

| Phase | Task | Issue | Depends on |
| :--- | :--- | :--- | :--- |
| 1. Database | Add the interviewers table | [#157](https://github.com/karkir0003/mocksignal/issues/157) | None |
| 1. Database | Keep interviewer records in step with role changes | [#158](https://github.com/karkir0003/mocksignal/issues/158) | #157 |
| 1. Database | Add database functions to apply and to review applications | [#159](https://github.com/karkir0003/mocksignal/issues/159) | #158 |
| 2. Admin page | Add an admin-only endpoint to list users | [#160](https://github.com/karkir0003/mocksignal/issues/160) | #157 |
| 2. Admin page | Add an admin-only endpoint to approve or deny applications | [#161](https://github.com/karkir0003/mocksignal/issues/161) | #159 |
| 2. Admin page | Email people when their interviewer status changes | [#162](https://github.com/karkir0003/mocksignal/issues/162) | #161 |
| 2. Admin page | Add a Users page for admins to manage interviewers | [#163](https://github.com/karkir0003/mocksignal/issues/163) | #160, #161, #162 |
| 3. Candidate intake | Add endpoints to apply as an interviewer and check your status | [#164](https://github.com/karkir0003/mocksignal/issues/164) | #159 |
| 3. Candidate intake | Let candidates apply to become an interviewer from their history page | [#165](https://github.com/karkir0003/mocksignal/issues/165) | #164, #163 |

**Later, not needed for launch:** [#141](https://github.com/karkir0003/mocksignal/issues/141) (review custom questions), [#130](https://github.com/karkir0003/mocksignal/issues/130) (suggest similar questions), and [#156](https://github.com/karkir0003/mocksignal/issues/156) (show candidates who interviewed them).
