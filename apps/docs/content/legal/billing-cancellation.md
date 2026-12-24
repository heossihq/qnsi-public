---
title: Billing, Renewal, Cancellation, and Refund Policy
description: How subscriptions renew, how cancellation works, when fees or credits may be refunded, and what happens to data after a downgrade or termination.
last_updated: 2026-12-20
copyright: © 2026 HEOSSI (PTE.) LTD. All rights reserved.
---
# Billing, Renewal, Cancellation, and Refund Policy

Last updated: 2026-12-20 · Effective: 2026-12-20

Draft pending review by qualified counsel. It must not be represented as counsel-approved.

> Generated from the single legal source of truth (`apps/web/lib/legal/`). Do not edit
> by hand - edit the source and run `pnpm gen:legal-docs`. The authoritative published
> version of every document is on the [QNSI Legal and Trust Center](https://qnsi.heossi.com/legal).

## Prices, taxes, and authorisation

The price, currency, billing interval, included usage, and any recurring character of a purchase are shown before checkout or stated in an Order Form. Prices exclude taxes unless expressly stated otherwise. You authorise HEOSSI and its payment provider to charge the payment method associated with your account for fees, usage charges, and applicable taxes when due.

Marketplace purchases are also governed by the applicable marketplace billing terms. If those terms conflict on payment processing, invoicing, or cancellation mechanics, the marketplace terms control for that subject only.

## Renewal and cancellation

A recurring self-service subscription renews for the same billing interval until cancelled. You may cancel through the QNSI Platform. Unless the checkout or Order Form states otherwise, cancellation takes effect at the end of the current paid billing period and access continues until then.

A marketplace subscription must be cancelled through the marketplace that bills it. Enterprise and committed-term subscriptions renew or expire as stated in their Order Form.

## Refunds and billing corrections

Except where required by law, expressly stated at checkout, or agreed in an Order Form, paid fees are non-refundable and cancellation does not generate a prorated refund. This does not limit any mandatory right to cancel, receive a refund, or obtain another remedy under applicable consumer law.

Report a suspected duplicate, incorrect, or unauthorised charge promptly to the billing contact. We will investigate and correct confirmed billing errors. Service credits are governed by the applicable SLA and are not cash refunds unless mandatory law requires otherwise.

## Downgrades, termination, and Customer Data

Before cancelling or downgrading, export Customer Data you need to keep.

If a payment for a paid plan fails and is not settled, the workspace keeps its plan for a payment grace period: 14 days on Developer plans (Dev Starter, Dev Pro, Dev Elite and Dev Team), 14 days on Business plans (Business Team, Business Advanced and Business Elite), 30 days on Enterprise plans (Enterprise Standard and Enterprise Pro) and the period stated in the Order Form, never less than 30 days, on Enterprise Elite and Specialized plans. When the grace period ends, or when a subscription is cancelled at the end of its paid period, the workspace reverts to the Free plan.

After a downgrade to Free, stored data above the Free storage allowance (10 GB) is read-only: it can be read and exported, and no more can be written. The read-only period is 30 days on Developer plans (Dev Starter, Dev Pro, Dev Elite and Dev Team), 60 days on Business plans (Business Team, Business Advanced and Business Elite), 90 days on Enterprise plans (Enterprise Standard and Enterprise Pro) and the period stated in the Order Form, never less than 90 days, on Enterprise Elite and Specialized plans. The period is set by the plan the workspace held before the downgrade.

At the end of the read-only period, QNSI permanently deletes stored documents above the Free allowance, oldest first, until the workspace is within it. Documents under a legal hold, a WORM lock, an unexpired retention date or a matching retention policy are not deleted. Objects stored through the bucket API count toward the allowance but are not deleted by this process. Nothing is deleted while the workspace's stored data cannot be measured. Paying the outstanding amount or upgrading at any time before the deletion cancels it.

A workspace on the Free plan that has not been downgraded from a paid plan is never subject to this deletion: when it is over its allowance it cannot store more, and nothing is removed.

Notices are sent to the billing contact recorded for the workspace when the read-only period starts and 14, 7, 3 and 1 days before the deletion, where those dates fall within the read-only period.

Termination and workspace deletion may be subject to a separate deletion window shown in the QNSI Platform, legal holds, security preservation, backups, and retention required by law. Data subject to immutable or compliance retention cannot be deleted before the applicable retention period expires.

## Contact

Billing questions and correction requests: qnsi-billing@heossi.com.
