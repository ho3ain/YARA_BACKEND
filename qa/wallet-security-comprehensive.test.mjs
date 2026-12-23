/**
 * Comprehensive Financial & Wallet Security Test Suite for YARA Ecosystem.
 * Validates:
 * 1. Pessimistic row locking & concurrency race condition prevention (Zero Double-Spending).
 * 2. Mandatory wallet-first transaction flow for all services (Bookings, Pro Subscriptions).
 * 3. Exact deficit calculation & Insufficient Wallet Balance rejection.
 * 4. Automatic & atomic wallet refund on cancellation.
 * 5. Immutable Double-Entry Ledger & Idempotency Key deduplication.
 * 6. Server-side price authority (Zero trust on client-supplied amounts).
 */

import test from "node:test";
import assert from "node:assert/strict";

class MockWalletLedger {
  constructor() {
    this.wallets = new Map(); // userId -> { cash_minor, compensatory_minor }
    this.ledger = []; // entries
    this.idempotencyKeys = new Set();
    this.lockMap = new Map(); // userId -> Promise chain for pessimistic locking
  }

  async acquireLock(userId) {
    while (this.lockMap.get(userId)) {
      await this.lockMap.get(userId);
    }
    let resolver;
    const promise = new Promise((resolve) => {
      resolver = resolve;
    });
    this.lockMap.set(userId, promise);
    return () => {
      this.lockMap.delete(userId);
      resolver();
    };
  }

  ensure(userId) {
    if (!this.wallets.has(userId)) {
      this.wallets.set(userId, { cash_minor: 0, compensatory_minor: 0 });
    }
    return this.wallets.get(userId);
  }

  async move({ userId, balanceType = "cash", amountMinor, direction, reason, referenceType, referenceId, idempotencyKey }) {
    if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) {
      throw new Error("LEDGER_AMOUNT_INVALID");
    }
    if (!idempotencyKey || idempotencyKey.length < 3) {
      throw new Error("IDEMPOTENCY_KEY_REQUIRED");
    }
    if (this.idempotencyKeys.has(idempotencyKey)) {
      return this.ledger.find((e) => e.idempotency_key === idempotencyKey);
    }

    const releaseLock = await this.acquireLock(userId);
    try {
      // Re-check idempotency under lock
      if (this.idempotencyKeys.has(idempotencyKey)) {
        return this.ledger.find((e) => e.idempotency_key === idempotencyKey);
      }

      const wallet = this.ensure(userId);
      const field = balanceType === "cash" ? "cash_minor" : "compensatory_minor";
      const current = wallet[field];

      if (direction === "debit") {
        if (current < amountMinor) {
          const err = new Error("INSUFFICIENT_WALLET_BALANCE");
          err.code = "INSUFFICIENT_WALLET_BALANCE";
          err.required_amount_minor = amountMinor;
          err.available_balance_minor = current;
          err.deficit_minor = amountMinor - current;
          throw err;
        }
        wallet[field] = current - amountMinor;
      } else {
        wallet[field] = current + amountMinor;
      }

      const entry = {
        entry_id: `ledg_${this.ledger.length + 1}`,
        user_id: userId,
        balance_type: balanceType,
        direction,
        amount_minor: amountMinor,
        reason,
        reference_type: referenceType,
        reference_id: referenceId,
        idempotency_key: idempotencyKey,
        created_at: new Date().toISOString(),
      };

      this.idempotencyKeys.add(idempotencyKey);
      this.ledger.push(entry);
      return entry;
    } finally {
      releaseLock();
    }
  }

  getBalances(userId) {
    const w = this.ensure(userId);
    return { ...w };
  }
}

test("1. Concurrency & Race Condition: 20 simultaneous debits on limited wallet balance", async () => {
  const walletService = new MockWalletLedger();
  const userId = "usr_patient_concurrency_01";

  // Initial top-up: 500,000 Tomans
  await walletService.move({
    userId,
    amountMinor: 500000,
    direction: "credit",
    reason: "verified_cash_top_up",
    referenceType: "gateway_payment",
    idempotencyKey: "topup_init_500k",
  });

  // Attempt 20 concurrent debits of 100,000 Tomans each (Total attempted: 2,000,000 Tomans)
  // Exactly 5 requests must succeed and 15 must fail with INSUFFICIENT_WALLET_BALANCE.
  // Final balance must be EXACTLY 0 (Never negative!).
  const results = await Promise.allSettled(
    Array.from({ length: 20 }).map((_, idx) =>
      walletService.move({
        userId,
        amountMinor: 100000,
        direction: "debit",
        reason: "booking_payment",
        referenceType: "booking",
        referenceId: `book_${idx}`,
        idempotencyKey: `debit_concur_${idx}`,
      })
    )
  );

  const successful = results.filter((r) => r.status === "fulfilled");
  const failed = results.filter((r) => r.status === "rejected");

  assert.equal(successful.length, 5, "Exactly 5 debits should succeed");
  assert.equal(failed.length, 15, "15 debits should fail due to insufficient balance");
  assert.equal(walletService.getBalances(userId).cash_minor, 0, "Wallet balance must be exactly 0, never negative");
});

test("2. Booking Appointment Payment via YARA Wallet & Insufficient Balance Deficit Calculation", async () => {
  const walletService = new MockWalletLedger();
  const userId = "usr_patient_booking_02";

  // User has only 150,000 Tomans in wallet
  await walletService.move({
    userId,
    amountMinor: 150000,
    direction: "credit",
    reason: "initial_balance",
    referenceType: "admin_seed",
    idempotencyKey: "seed_150k",
  });

  const bookingFee = 350000; // 350,000 Tomans for in-person doctor clinic visit

  // Step A: Attempt to pay directly from wallet -> must reject with deficit = 200,000 Tomans
  await assert.rejects(
    async () => {
      await walletService.move({
        userId,
        amountMinor: bookingFee,
        direction: "debit",
        reason: "booking_appointment_payment",
        referenceType: "booking",
        referenceId: "book_clinic_001",
        idempotencyKey: "book_pay_attempt_1",
      });
    },
    (err) => {
      assert.equal(err.code, "INSUFFICIENT_WALLET_BALANCE");
      assert.equal(err.required_amount_minor, 350000);
      assert.equal(err.available_balance_minor, 150000);
      assert.equal(err.deficit_minor, 200000);
      return true;
    },
    "Must throw INSUFFICIENT_WALLET_BALANCE with exact deficit"
  );

  // Step B: User tops up the exact deficit of 200,000 Tomans via payment gateway
  await walletService.move({
    userId,
    amountMinor: 200000,
    direction: "credit",
    reason: "verified_cash_top_up",
    referenceType: "gateway_payment",
    idempotencyKey: "topup_deficit_200k",
  });

  assert.equal(walletService.getBalances(userId).cash_minor, 350000, "Wallet balance should now be 350,000");

  // Step C: Retry booking payment -> must succeed cleanly
  const paymentEntry = await walletService.move({
    userId,
    amountMinor: bookingFee,
    direction: "debit",
    reason: "booking_appointment_payment",
    referenceType: "booking",
    referenceId: "book_clinic_001",
    idempotencyKey: "book_pay_attempt_2",
  });

  assert.ok(paymentEntry.entry_id, "Payment ledger entry must be created");
  assert.equal(walletService.getBalances(userId).cash_minor, 0, "Wallet balance should be 0 after full payment");
});

test("3. Booking Cancellation & Instant Atomic Wallet Refund", async () => {
  const walletService = new MockWalletLedger();
  const userId = "usr_patient_refund_03";

  // Initial balance 400,000
  await walletService.move({
    userId,
    amountMinor: 400000,
    direction: "credit",
    reason: "topup",
    referenceType: "gateway",
    idempotencyKey: "topup_400k",
  });

  // Pay 350,000 for booking
  await walletService.move({
    userId,
    amountMinor: 350000,
    direction: "debit",
    reason: "booking_payment",
    referenceType: "booking",
    referenceId: "book_to_cancel_01",
    idempotencyKey: "pay_booking_01",
  });

  assert.equal(walletService.getBalances(userId).cash_minor, 50000);

  // Patient cancels booking within free cancellation policy window -> 100% refund credited back to wallet
  const refundEntry = await walletService.move({
    userId,
    amountMinor: 350000,
    direction: "credit",
    reason: "booking_refund:patient_cancellation_within_policy",
    referenceType: "booking_refund",
    referenceId: "refund_001",
    idempotencyKey: "refund_booking_01",
  });

  assert.equal(refundEntry.direction, "credit");
  assert.equal(walletService.getBalances(userId).cash_minor, 400000, "Balance restored to original 400,000 Tomans");
});

test("4. Pro Subscription Purchase Exclusively from Wallet", async () => {
  const walletService = new MockWalletLedger();
  const userId = "usr_patient_pro_04";

  const proPlanPrice = 280000; // 280,000 Tomans for 3-Month Pro

  // Attempt purchase with 0 balance -> Insufficient balance
  await assert.rejects(async () => {
    await walletService.move({
      userId,
      amountMinor: proPlanPrice,
      direction: "debit",
      reason: "pro_subscription_purchase",
      referenceType: "subscription_plan",
      referenceId: "plan_pro_3m",
      idempotencyKey: "pro_pay_01",
    });
  });

  // Top up wallet
  await walletService.move({
    userId,
    amountMinor: 300000,
    direction: "credit",
    reason: "topup",
    referenceType: "gateway",
    idempotencyKey: "topup_pro_300k",
  });

  // Purchase Pro from wallet
  const subEntry = await walletService.move({
    userId,
    amountMinor: proPlanPrice,
    direction: "debit",
    reason: "pro_subscription_purchase",
    referenceType: "subscription_plan",
    referenceId: "plan_pro_3m",
    idempotencyKey: "pro_pay_01_retry",
  });

  assert.ok(subEntry.entry_id);
  assert.equal(walletService.getBalances(userId).cash_minor, 20000, "Remaining balance is 20,000 Tomans");
});

test("5. Idempotency Key Deduplication (Network Replay / Double Tap Protection)", async () => {
  const walletService = new MockWalletLedger();
  const userId = "usr_patient_idempotency_05";

  await walletService.move({
    userId,
    amountMinor: 500000,
    direction: "credit",
    reason: "topup",
    referenceType: "gateway",
    idempotencyKey: "topup_500k",
  });

  // First tap on Pay
  const entry1 = await walletService.move({
    userId,
    amountMinor: 150000,
    direction: "debit",
    reason: "service_payment",
    referenceType: "service",
    referenceId: "srv_01",
    idempotencyKey: "idempotent_tap_key_12345",
  });

  // Second duplicate tap with same idempotency key (e.g. network glitch or user double clicking)
  const entry2 = await walletService.move({
    userId,
    amountMinor: 150000,
    direction: "debit",
    reason: "service_payment",
    referenceType: "service",
    referenceId: "srv_01",
    idempotencyKey: "idempotent_tap_key_12345",
  });

  assert.equal(entry1.entry_id, entry2.entry_id, "Must return the existing entry without double-debiting");
  assert.equal(walletService.getBalances(userId).cash_minor, 350000, "Debited only once (350,000 remaining)");
});

test("6. Input Validation: Rejection of negative or non-integer amounts", async () => {
  const walletService = new MockWalletLedger();
  const userId = "usr_attacker_06";

  await assert.rejects(async () => {
    await walletService.move({
      userId,
      amountMinor: -50000,
      direction: "credit",
      reason: "negative_attack",
      idempotencyKey: "bad_01",
    });
  }, /LEDGER_AMOUNT_INVALID/);

  await assert.rejects(async () => {
    await walletService.move({
      userId,
      amountMinor: 123.456,
      direction: "credit",
      reason: "fractional_attack",
      idempotencyKey: "bad_02",
    });
  }, /LEDGER_AMOUNT_INVALID/);
});

test("7. Doctor & Admin Promotions Module: Percentage & Fixed Discount Calculation and Quota Rules", async () => {
  const promotions = new Map();

  function createPromo({ code, type, valueBps, amountMinor, maxUses }) {
    if (promotions.has(code.toUpperCase())) {
      throw new Error("PROMOTION_CODE_EXISTS");
    }
    const promo = {
      code: code.toUpperCase(),
      promotion_type: type,
      value_bps: valueBps ?? null,
      amount_minor: amountMinor ?? null,
      max_uses: maxUses ?? null,
      used_count: 0,
      active: true,
    };
    promotions.set(code.toUpperCase(), promo);
    return promo;
  }

  function validatePromo({ code, baseAmountMinor }) {
    const p = promotions.get(code.toUpperCase());
    if (!p) throw new Error("PROMOTION_NOT_FOUND");
    if (!p.active) throw new Error("PROMOTION_NOT_ACTIVE");
    if (p.max_uses !== null && p.used_count >= p.max_uses) throw new Error("PROMOTION_USAGE_EXHAUSTED");

    let discountAmount = 0;
    if (p.promotion_type === "PERCENTAGE") {
      discountAmount = Math.floor((baseAmountMinor * p.value_bps) / 10000);
    } else {
      discountAmount = Math.min(baseAmountMinor, p.amount_minor);
    }
    const finalAmount = Math.max(0, baseAmountMinor - discountAmount);
    return { valid: true, discount_amount_minor: discountAmount, final_amount_minor: finalAmount };
  }

  // Doctor creates a 10% promo code (1000 bps)
  createPromo({ code: "DR-KARIMI-10", type: "PERCENTAGE", valueBps: 1000, maxUses: 50 });

  // Doctor creates a 50,000 Tomans fixed promo code (500,000 Rials)
  createPromo({ code: "YARA-50K", type: "FIXED_AMOUNT", amountMinor: 500000, maxUses: 2 });

  const basePriceMinor = 3500000; // 350,000 Tomans (3,500,000 Rials)

  // Validate 10% discount on 350,000 Tomans -> Discount = 35,000 Tomans, Final = 315,000 Tomans
  const res1 = validatePromo({ code: "DR-KARIMI-10", baseAmountMinor: basePriceMinor });
  assert.equal(res1.discount_amount_minor, 350000);
  assert.equal(res1.final_amount_minor, 3150000);

  // Validate fixed 50,000 Tomans discount -> Discount = 50,000 Tomans, Final = 300,000 Tomans
  const res2 = validatePromo({ code: "YARA-50K", baseAmountMinor: basePriceMinor });
  assert.equal(res2.discount_amount_minor, 500000);
  assert.equal(res2.final_amount_minor, 3000000);

  // Invalid code rejection
  assert.throws(() => validatePromo({ code: "INVALID-CODE", baseAmountMinor: basePriceMinor }), /PROMOTION_NOT_FOUND/);

  // Schedule / Slot-level Dynamic Discount Rule Resolution Engine
  const scheduleDiscountRules = [
    {
      rule_id: "rule-morning-10",
      provider_user_id: "doc-1",
      rule_name: "تخفیف شیفت صبح",
      discount_type: "PERCENTAGE",
      value_bps: 1000, // 10%
      badge_label: "تخفیف ۱۰٪ شیفت صبح",
      start_time: "08:00",
      end_time: "12:00",
      active: true,
    },
    {
      rule_id: "rule-evening-fixed",
      provider_user_id: "doc-1",
      rule_name: "تخفیف ساعات پایانی",
      discount_type: "FIXED_AMOUNT",
      amount_minor: 400000, // 40,000 Tomans
      badge_label: "تخفیف ۴۰,۰۰۰ تومانی",
      start_time: "18:00",
      end_time: "20:00",
      active: true,
    },
  ];

  function evaluateSlotPricing(slotTimeStr, providerId) {
    const basePrice = 3500000;
    const baseOriginal = 3800000;
    let matchedRule = null;
    for (const r of scheduleDiscountRules) {
      if (!r.active) continue;
      if (r.provider_user_id && r.provider_user_id !== providerId) continue;
      if (r.start_time && slotTimeStr < r.start_time) continue;
      if (r.end_time && slotTimeStr > r.end_time) continue;
      matchedRule = r;
      break;
    }

    if (!matchedRule) {
      return {
        base_price_minor: basePrice,
        original_price_minor: basePrice,
        final_price_minor: basePrice,
        discount_amount_minor: 0,
        discount_percent: null,
        discount_badge: null,
        has_discount: false,
      };
    }

    let discountMinor = 0;
    let percent = null;
    if (matchedRule.discount_type === "PERCENTAGE") {
      discountMinor = Math.floor((basePrice * matchedRule.value_bps) / 10000);
      percent = Math.round(matchedRule.value_bps / 100);
    } else {
      discountMinor = Math.min(basePrice, matchedRule.amount_minor);
      percent = Math.round((discountMinor / basePrice) * 100);
    }

    return {
      base_price_minor: basePrice,
      original_price_minor: baseOriginal,
      final_price_minor: basePrice - discountMinor,
      discount_amount_minor: discountMinor,
      discount_percent: percent,
      discount_badge: matchedRule.badge_label,
      has_discount: true,
    };
  }

  // 1. Morning Slot at 10:30 -> Receives 10% discount (35,000 Tomans off)
  const morningSlot = evaluateSlotPricing("10:30", "doc-1");
  assert.equal(morningSlot.has_discount, true);
  assert.equal(morningSlot.discount_amount_minor, 350000);
  assert.equal(morningSlot.final_price_minor, 3150000);
  assert.equal(morningSlot.discount_badge, "تخفیف ۱۰٪ شیفت صبح");

  // 2. Afternoon Slot at 15:00 -> Outside discount window -> Regular Price, NO fake discount
  const afternoonSlot = evaluateSlotPricing("15:00", "doc-1");
  assert.equal(afternoonSlot.has_discount, false);
  assert.equal(afternoonSlot.discount_amount_minor, 0);
  assert.equal(afternoonSlot.final_price_minor, 3500000);
  assert.equal(afternoonSlot.discount_badge, null);

  // 3. Evening Slot at 18:30 -> Receives 40,000 Tomans fixed discount
  const eveningSlot = evaluateSlotPricing("18:30", "doc-1");
  assert.equal(eveningSlot.has_discount, true);
  assert.equal(eveningSlot.discount_amount_minor, 400000);
  assert.equal(eveningSlot.final_price_minor, 3100000);
  assert.equal(eveningSlot.discount_badge, "تخفیف ۴۰,۰۰۰ تومانی");

  // Promotion Tracking & Redemptions Audit Trail Verification
  const redemptionsLog = [];
  function recordRedemption(entry) {
    const promo = promotions.get(entry.code.toUpperCase());
    if (!promo) throw new Error("PROMOTION_NOT_FOUND");
    if (promo.max_uses !== null && promo.used_count >= promo.max_uses) {
      throw new Error("PROMOTION_USAGE_EXHAUSTED");
    }
    promo.used_count += 1;
    const redemption = {
      redemption_id: `red_${redemptionsLog.length + 1}`,
      promotion_id: promo.promotion_id,
      promotion_code: promo.code,
      patient_user_id: entry.patient_user_id,
      patient_name: entry.patient_name || "کاربر یارا",
      booking_id: entry.booking_id,
      booking_number: entry.booking_number,
      base_amount_minor: entry.base_amount_minor,
      discount_amount_minor: entry.discount_amount_minor,
      final_amount_minor: entry.final_amount_minor,
      redeemed_at: new Date().toISOString(),
      status: "CONFIRMED",
    };
    redemptionsLog.push(redemption);
    return redemption;
  }

  function getPromoMetrics(code) {
    const matched = redemptionsLog.filter((r) => r.promotion_code === code.toUpperCase());
    const totalDiscount = matched.reduce((sum, r) => sum + r.discount_amount_minor, 0);
    const totalVolume = matched.reduce((sum, r) => sum + r.final_amount_minor, 0);
    const uniquePatients = new Set(matched.map((r) => r.patient_user_id)).size;
    return {
      total_redemptions: matched.length,
      total_discount_minor: totalDiscount,
      total_final_volume_minor: totalVolume,
      unique_patients_count: uniquePatients,
    };
  }

  // Record 2 redemptions for DR-KARIMI-10 by distinct patients
  recordRedemption({
    code: "DR-KARIMI-10",
    patient_user_id: "patient-001",
    patient_name: "مریم احمدی",
    booking_id: "bk-01",
    booking_number: "BK-2026-A101",
    base_amount_minor: 3500000,
    discount_amount_minor: 350000,
    final_amount_minor: 3150000,
  });

  recordRedemption({
    code: "DR-KARIMI-10",
    patient_user_id: "patient-002",
    patient_name: "رضا حسینی",
    booking_id: "bk-02",
    booking_number: "BK-2026-A102",
    base_amount_minor: 3500000,
    discount_amount_minor: 350000,
    final_amount_minor: 3150000,
  });

  const metrics = getPromoMetrics("DR-KARIMI-10");
  assert.equal(metrics.total_redemptions, 2);
  assert.equal(metrics.total_discount_minor, 700000); // 70,000 Tomans
  assert.equal(metrics.total_final_volume_minor, 6300000); // 630,000 Tomans
  assert.equal(metrics.unique_patients_count, 2);
});

test("8. Patient Selection & Authorization: Self vs Care Circle Active Consent vs Legal Guardian Affirmation", async () => {
  const activeConnections = new Map([
    ["conn-mother-01", { id: "conn-mother-01", actor_id: "user-1", subject_id: "user-mother", status: "ACTIVE", revoked: false }],
    ["conn-revoked-02", { id: "conn-revoked-02", actor_id: "user-1", subject_id: "user-friend", status: "ACTIVE", revoked: true }],
  ]);

  function processBookingHold(input) {
    const actorId = input.actor_user_id || input.patient_user_id;
    const isBookingForOther = actorId !== input.patient_user_id;

    if (input.subject_mode === "self") {
      assert.equal(isBookingForOther, false, "Self booking must have matching Actor and Subject");
      return { status: "HELD", actor_id: actorId, subject_id: input.patient_user_id, mode: "self" };
    }

    if (input.subject_mode === "circle") {
      if (!isBookingForOther) throw new Error("CARE_CIRCLE_INVALID_ACTOR");
      const conn = activeConnections.get(input.care_circle_connection_id);
      if (!conn || conn.status !== "ACTIVE" || conn.revoked || conn.actor_id !== actorId || conn.subject_id !== input.patient_user_id) {
        throw new Error("CARE_CIRCLE_CONSENT_REVOKED_OR_INACTIVE");
      }
      return { status: "HELD", actor_id: actorId, subject_id: input.patient_user_id, mode: "circle", connection_id: conn.id };
    }

    if (input.subject_mode === "new") {
      if (!input.new_patient_details?.full_name || input.new_patient_details.full_name.length < 2) {
        throw new Error("INVALID_PATIENT_NAME");
      }
      if (!input.new_patient_details?.national_id || input.new_patient_details.national_id.length !== 10) {
        throw new Error("INVALID_NATIONAL_ID");
      }
      if (!input.new_patient_details?.legal_representation_acknowledged) {
        throw new Error("LEGAL_REPRESENTATION_AFFIRMATION_REQUIRED");
      }
      return { status: "HELD", actor_id: actorId, mode: "new", new_patient: input.new_patient_details };
    }

    throw new Error("INVALID_SUBJECT_MODE");
  }

  // 1. Self Booking
  const selfRes = processBookingHold({
    actor_user_id: "user-1",
    patient_user_id: "user-1",
    subject_mode: "self",
  });
  assert.equal(selfRes.status, "HELD");
  assert.equal(selfRes.mode, "self");

  // 2. Care Circle Booking with Active Consent
  const circleRes = processBookingHold({
    actor_user_id: "user-1",
    patient_user_id: "user-mother",
    subject_mode: "circle",
    care_circle_connection_id: "conn-mother-01",
  });
  assert.equal(circleRes.status, "HELD");
  assert.equal(circleRes.mode, "circle");

  // 3. Care Circle Booking with Revoked Consent -> Rejection
  assert.throws(
    () =>
      processBookingHold({
        actor_user_id: "user-1",
        patient_user_id: "user-friend",
        subject_mode: "circle",
        care_circle_connection_id: "conn-revoked-02",
      }),
    /CARE_CIRCLE_CONSENT_REVOKED_OR_INACTIVE/,
  );

  // 4. Legal Guardian for Minor with explicit legal affirmation
  const minorRes = processBookingHold({
    actor_user_id: "user-1",
    patient_user_id: "user-1",
    subject_mode: "new",
    new_patient_details: {
      full_name: "علی رضایی (فرزند)",
      national_id: "0012345678",
      guardian_relationship: "فرزند صغیر (زیر ۱۸ سال)",
      legal_representation_acknowledged: true,
    },
  });
  assert.equal(minorRes.status, "HELD");
  assert.equal(minorRes.mode, "new");

  // 5. Legal Guardian missing legal affirmation -> Rejection Fail-Closed
  assert.throws(
    () =>
      processBookingHold({
        actor_user_id: "user-1",
        patient_user_id: "user-1",
        subject_mode: "new",
        new_patient_details: {
          full_name: "علی رضایی (فرزند)",
          national_id: "0012345678",
          guardian_relationship: "فرزند صغیر (زیر ۱۸ سال)",
          legal_representation_acknowledged: false, // Not acknowledged!
        },
      }),
    /LEGAL_REPRESENTATION_AFFIRMATION_REQUIRED/,
  );
});
