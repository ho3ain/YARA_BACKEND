import {
  parseScheduleDiscountWeekdays,
  scheduleDiscountAmountMinor,
  scheduleDiscountRuleMatches,
} from './scheduleDiscount';

describe('scheduleDiscountRuleMatches', () => {
  it('uses the provider-local weekday and wall-clock time across a UTC day boundary', () => {
    const rule = {
      days_of_week: [6],
      start_time: '00:00',
      end_time: '01:00',
    };

    // Friday 21:00 UTC is Saturday 00:30 in Asia/Tehran.
    expect(
      scheduleDiscountRuleMatches(
        rule,
        '2027-01-01T21:00:00.000Z',
        'Asia/Tehran',
      ),
    ).toBe(true);
    expect(
      scheduleDiscountRuleMatches(rule, '2027-01-01T21:00:00.000Z', 'UTC'),
    ).toBe(false);
  });

  it('evaluates validity bounds at the slot instant rather than catalog read time', () => {
    const slot = '2027-02-01T10:00:00.000Z';
    expect(
      scheduleDiscountRuleMatches(
        { starts_at: '2027-02-01T11:00:00.000Z' },
        slot,
        'Asia/Tehran',
      ),
    ).toBe(false);
    expect(
      scheduleDiscountRuleMatches(
        { ends_at: '2027-02-01T09:00:00.000Z' },
        slot,
        'Asia/Tehran',
      ),
    ).toBe(false);
    expect(
      scheduleDiscountRuleMatches(
        {
          starts_at: '2027-02-01T09:00:00.000Z',
          ends_at: '2027-02-01T11:00:00.000Z',
        },
        slot,
        'Asia/Tehran',
      ),
    ).toBe(true);
  });

  it('fails closed for an invalid slot or rule bound', () => {
    expect(
      scheduleDiscountRuleMatches({}, 'not-a-date', 'Asia/Tehran'),
    ).toBe(false);
    expect(
      scheduleDiscountRuleMatches(
        { starts_at: 'not-a-date' },
        '2027-02-01T10:00:00.000Z',
        'Asia/Tehran',
      ),
    ).toBe(false);
  });

  it('reads simple-array and PostgreSQL array weekday representations', () => {
    expect(parseScheduleDiscountWeekdays('6,0')).toEqual([6, 0]);
    expect(parseScheduleDiscountWeekdays('{6,0}')).toEqual([6, 0]);
    expect(parseScheduleDiscountWeekdays('[6, 0]')).toEqual([6, 0]);
    expect(parseScheduleDiscountWeekdays([6, '0'])).toEqual([6, 0]);
    expect(parseScheduleDiscountWeekdays('')).toEqual([]);
  });

  it('does not broaden malformed weekdays or times into a discount', () => {
    const slot = '2027-01-01T21:00:00.000Z'; // Saturday 00:30 in Tehran.
    expect(
      scheduleDiscountRuleMatches(
        { days_of_week: 'not-a-weekday' },
        slot,
        'Asia/Tehran',
      ),
    ).toBe(false);
    expect(
      scheduleDiscountRuleMatches(
        { days_of_week: [7] },
        slot,
        'Asia/Tehran',
      ),
    ).toBe(false);
    expect(
      scheduleDiscountRuleMatches(
        { start_time: '25:00' },
        slot,
        'Asia/Tehran',
      ),
    ).toBe(false);
  });

  it('rejects invalid discount amounts instead of creating a negative or NaN price', () => {
    expect(
      scheduleDiscountAmountMinor(
        { discount_type: 'PERCENTAGE', value_bps: -100 },
        100000,
      ),
    ).toBeNull();
    expect(
      scheduleDiscountAmountMinor(
        { discount_type: 'PERCENTAGE', value_bps: Number.NaN },
        100000,
      ),
    ).toBeNull();
    expect(
      scheduleDiscountAmountMinor(
        { discount_type: 'FIXED_AMOUNT', amount_minor: -1 },
        100000,
      ),
    ).toBeNull();
    expect(
      scheduleDiscountAmountMinor(
        { discount_type: 'FIXED_AMOUNT', amount_minor: 200000 },
        100000,
      ),
    ).toBe(100000);
  });
});
