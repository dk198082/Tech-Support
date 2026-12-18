# Alerts / Notifications (Bell)

## Current scope

The Alerts / Notifications bell is currently an **SLA-only notification center**. It does not currently include email, Teams, assignment, case-status, or Knowledge Base notifications.

## What it does today

- Checks active cases once per second in the browser.
- Creates an alert when a case crosses the **30-minute SLA threshold**.
- Creates an alert on startup for cases already within 30 minutes of breach.
- Shows **“SLA already breached”** when a case's SLA time is already negative.
- Skips cases that are:
  - Closed
  - Pending Resolution
- Sets severity based on case priority:
  - **Critical** for High or Critical priority cases
  - **Warning** for other priorities

## Bell interactions

- Shows an unread count badge.
- Clicking an alert navigates to its related case and marks the alert as read.
- Supports **Mark all read**.
- Supports dismissing individual alerts.
- Closes when clicking outside the panel.
- Clears alerts on logout.

## Persistence and limitations

- Notifications are stored in browser `sessionStorage`.
- They survive navigation and hot reloads within the current session.
- They are cleared when the session ends or the agent logs out.
- They are not stored server-side or shared between agents.
- There are no push notifications, email alerts, Teams alerts, or real-time cross-user notifications.

## Current panel wording

The panel footer accurately describes the current behavior:

> Alerts clear on logout · SLA warnings only

## Summary

Today, the bell is a local, browser-session-based SLA warning mechanism. It alerts agents about cases approaching or exceeding their SLA, and provides read, dismiss, and case-navigation actions. Other operational events are not yet connected to the bell.