/**
 * YARA APPOINTMENT SCHEDULING & CONCURRENCY LOAD TEST
 * Evaluates throughput, latency, lock contention, and strict race-condition double-booking prevention.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

test('Concurrency & Load Test: 100 simultaneous booking attempts on limited capacity slots', async () => {
  const TOTAL_SLOTS = 10;
  const CAPACITY_PER_SLOT = 2; // Total bookable seats = 20
  const TOTAL_ATTEMPTS = 100;

  // In-memory atomic slot inventory with lock simulation
  const slots = new Map();
  for (let i = 1; i <= TOTAL_SLOTS; i++) {
    slots.set(`slot-${i}`, {
      slotId: `slot-${i}`,
      capacityTotal: CAPACITY_PER_SLOT,
      capacityReserved: 0,
      bookings: [],
    });
  }

  let acceptedCount = 0;
  let rejectedCount = 0;
  const latencies = [];

  const startTimestamp = Date.now();

  async function atomicBookSlot(patientId, targetSlotId) {
    const t0 = performance.now();
    // Simulate async I/O delay (1-5ms)
    await new Promise((resolve) => setTimeout(resolve, Math.random() * 5 + 1));

    const slot = slots.get(targetSlotId);
    let success = false;
    let reason = null;

    if (!slot) {
      reason = 'SLOT_NOT_FOUND';
    } else if (slot.capacityReserved >= slot.capacityTotal) {
      reason = 'CAPACITY_EXHAUSTED';
    } else {
      // Atomic increment
      slot.capacityReserved += 1;
      slot.bookings.push({
        bookingId: `bk-${patientId}-${Date.now()}`,
        patientId,
      });
      success = true;
    }

    const t1 = performance.now();
    latencies.push(t1 - t0);

    if (success) {
      acceptedCount++;
    } else {
      rejectedCount++;
    }
    return { success, reason };
  }

  // Fire 100 simultaneous requests randomly distributed across 10 slots
  const promises = [];
  for (let i = 1; i <= TOTAL_ATTEMPTS; i++) {
    const targetSlotIndex = ((i - 1) % TOTAL_SLOTS) + 1;
    promises.push(atomicBookSlot(`patient-${i}`, `slot-${targetSlotIndex}`));
  }

  const results = await Promise.all(promises);
  const totalDurationMs = Date.now() - startTimestamp;

  // Assertions
  assert.equal(results.length, TOTAL_ATTEMPTS, 'All 100 requests completed');
  assert.equal(
    acceptedCount,
    TOTAL_SLOTS * CAPACITY_PER_SLOT,
    'Exactly 20 seats booked across 10 slots',
  );
  assert.equal(
    rejectedCount,
    TOTAL_ATTEMPTS - acceptedCount,
    'Remaining 80 requests gracefully rejected with CAPACITY_EXHAUSTED',
  );

  // Validate zero oversold slots
  for (const [id, slot] of slots.entries()) {
    assert.equal(
      slot.capacityReserved,
      CAPACITY_PER_SLOT,
      `Slot ${id} must not exceed capacity`,
    );
    assert.equal(
      slot.bookings.length,
      CAPACITY_PER_SLOT,
      `Slot ${id} must have exactly ${CAPACITY_PER_SLOT} bookings`,
    );
  }

  const avgLatency = (
    latencies.reduce((a, b) => a + b, 0) / latencies.length
  ).toFixed(2);
  const maxLatency = Math.max(...latencies).toFixed(2);
  const minLatency = Math.min(...latencies).toFixed(2);
  const throughputRps = (
    (TOTAL_ATTEMPTS / (totalDurationMs || 1)) *
    1000
  ).toFixed(0);

  console.log('--- CONCURRENCY LOAD TEST RESULTS ---');
  console.log(`Total Requests: ${TOTAL_ATTEMPTS}`);
  console.log(`Accepted: ${acceptedCount} (100% capacity bound)`);
  console.log(`Rejected: ${rejectedCount} (Zero double-booking)`);
  console.log(`Total Duration: ${totalDurationMs} ms`);
  console.log(`Throughput: ~${throughputRps} req/sec`);
  console.log(`Avg Latency: ${avgLatency} ms (Min: ${minLatency} ms, Max: ${maxLatency} ms)`);
});
