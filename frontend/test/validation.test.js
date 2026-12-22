import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isPhone,
  optionalPhoneError,
  coordinatePairErrors,
  nameError,
  usernameError,
  emailDomainError,
  loginIdentifierError,
  passwordError,
  passwordStrength,
  tripDaysError,
  travellersCountError,
  budgetLimitError,
  waypointStopError,
  startDateError,
  endDateError,
  routePlaceError,
  sameRouteError,
  activityTextError,
  aiInstructionError,
  classifyTravellerAge,
  travellerAgeError,
  summarizeTravellerAges,
  resizeTravellerAges,
  parseAgesList,
} from '../src/lib/validation.js';

test('isPhone and optionalPhoneError accept valid phone numbers and reject invalid ones', () => {
  assert.equal(isPhone('+91 98765 43210'), true);
  assert.equal(isPhone('9876543210'), true);
  assert.equal(isPhone('abc'), false);
  assert.equal(optionalPhoneError(''), undefined);
  assert.match(optionalPhoneError('bad') || '', /valid phone/);
});

test('coordinatePairErrors rejects partial pairs and out-of-range coordinates', () => {
  assert.deepEqual(coordinatePairErrors('', ''), {});
  assert.deepEqual(coordinatePairErrors('32.24', '77.18'), {});
  assert.ok(coordinatePairErrors('32.24', '', 'Destination').lat);
  assert.ok(coordinatePairErrors('', '77.18', 'Destination').lng);
  assert.match(coordinatePairErrors('95', '77.18').lat, /-90 and 90/);
  assert.match(coordinatePairErrors('32.24', '190').lng, /-180 and 180/);
});

test('auth form validators check name, username, email domain, login identifier, and password strength', () => {
  assert.equal(nameError('Priya Nair'), undefined);
  assert.match(nameError('A!') || '', /valid name/);
  assert.equal(usernameError(''), undefined);
  assert.equal(usernameError('priya.nair_9'), undefined);
  assert.match(usernameError('12345') || '', /letter/);

  assert.match(emailDomainError('user@gamil.com') || '', /gmail\.com/);
  assert.match(emailDomainError('user@mailinator.com') || '', /Disposable/);
  assert.equal(emailDomainError('user@gmail.com'), undefined);

  assert.equal(loginIdentifierError('user@gmail.com'), undefined);
  assert.equal(loginIdentifierError('priya_nair'), undefined);
  assert.equal(loginIdentifierError('+91 98765 43210'), undefined);
  assert.match(loginIdentifierError('ab') || '', /valid email, username, or phone/);

  assert.match(passwordError('12345678') || '', /stronger/);
  assert.equal(passwordError('TraveX@2026'), undefined);
  assert.equal(passwordStrength('12345678').label, 'Weak');
  assert.equal(passwordStrength('TraveX@2026').label, 'Strong');
});

test('tripDaysError accepts blank or 1–30 whole days and rejects invalid input', () => {
  assert.equal(tripDaysError(''), undefined);
  assert.equal(tripDaysError('5'), undefined);
  assert.equal(tripDaysError('30'), undefined);
  assert.match(tripDaysError('0') || '', /at least 1 day/);
  assert.match(tripDaysError('-2') || '', /at least 1 day/);
  assert.match(tripDaysError('31') || '', /cannot exceed 30 days/);
  assert.match(tripDaysError('2.5') || '', /whole days/);
  assert.match(tripDaysError('abc') || '', /whole days/);
});

test('planner, route, activity, budget, date, and AI validators catch invalid inputs', () => {
  assert.equal(travellersCountError('2'), undefined);
  assert.match(travellersCountError('0') || '', /1 and 20/);
  assert.match(travellersCountError('25') || '', /1 and 20/);
  assert.match(travellersCountError('2.5') || '', /whole number/);

  assert.equal(budgetLimitError(''), undefined);
  assert.equal(budgetLimitError('25000'), undefined);
  assert.match(budgetLimitError('-500') || '', /negative/);
  assert.match(budgetLimitError('200') || '', /Minimum budget for this trip is ₹/i);
  assert.match(budgetLimitError('500') || '', /Minimum budget for this trip is ₹/i);
  assert.match(budgetLimitError('99999999') || '', /Maximum realistic budget/i);

  assert.equal(startDateError('2099-01-01', '2026-12-15'), undefined);
  assert.match(startDateError('2020-01-01', '2026-12-15') || '', /past/);
  assert.equal(endDateError('2099-01-05', '2099-01-01', '2026-12-15'), undefined);
  assert.match(endDateError('2099-01-01', '2099-01-05', '2026-12-15') || '', /before start date/);
  assert.match(endDateError('2020-01-01', '', '2026-12-15') || '', /past/);

  assert.equal(routePlaceError('Indore', 'Starting location', { required: true }), undefined);
  assert.match(routePlaceError('', 'Starting location', { required: true }) || '', /Enter starting/);
  assert.match(routePlaceError('1234', 'Destination', { required: true }) || '', /valid destination/);
  assert.match(sameRouteError('Indore', 'indore') || '', /same city/);
  assert.equal(sameRouteError('Indore', 'Manali'), undefined);

  assert.equal(activityTextError('Hadimba Temple'), undefined);
  assert.match(activityTextError('a') || '', /at least 2/);
  assert.equal(aiInstructionError('reduce costs'), undefined);
  assert.match(aiInstructionError('!') || '', /at least 2/);
});

test('traveller age classifiers and validators distinguish child, adult, and senior citizen ages', () => {
  assert.equal(classifyTravellerAge('8')?.category, 'child');
  assert.equal(classifyTravellerAge('8')?.label, 'Child (<18)');
  assert.equal(classifyTravellerAge('34')?.category, 'adult');
  assert.equal(classifyTravellerAge('66')?.category, 'senior');
  assert.equal(classifyTravellerAge('66')?.label, 'Senior Citizen (60+)');

  assert.equal(travellerAgeError('0', 1), undefined);
  assert.equal(travellerAgeError('35', 1), undefined);
  assert.equal(travellerAgeError('100', 2), undefined);
  assert.match(travellerAgeError('', 3) || '', /Enter age for Member 3/);
  assert.match(travellerAgeError('-4', 1) || '', /whole number/);
  assert.match(travellerAgeError('24.5', 1) || '', /whole number/);
  assert.match(travellerAgeError('abc', 1) || '', /whole number/);
  assert.match(travellerAgeError('105', 1) || '', /between 0 and 100/);

  const sum = summarizeTravellerAges(['34', '8', '66']);
  assert.equal(sum.allValid, true);
  assert.equal(sum.adults, 1);
  assert.equal(sum.children, 1);
  assert.equal(sum.seniors, 1);
  assert.equal(sum.hasMinorWithoutAdult, false);
  assert.equal(sum.summaryLabel, '1 Adult · 1 Child · 1 Senior');

  const minorOnly = summarizeTravellerAges(['10', '15']);
  assert.equal(minorOnly.allValid, true);
  assert.equal(minorOnly.children, 2);
  assert.equal(minorOnly.teens, 1);
  assert.equal(minorOnly.hasMinorWithoutAdult, true);

  assert.deepEqual(resizeTravellerAges(['34', '8'], 4), ['34', '8', '', '']);
  assert.deepEqual(resizeTravellerAges(['34', '8', '66'], 2), ['34', '8']);
  assert.deepEqual(parseAgesList('34,8,66', 3), ['34', '8', '66']);
  assert.deepEqual(parseAgesList('34,8', 3), ['34', '8', '']);
});

test('dynamic budget bounds adapt to destination, days, travellers, transport, stay, and style', async () => {
  const { computeDynamicBudgetBounds } = await import('../src/lib/budgetBounds.js');

  const shortSoloHostel = computeDynamicBudgetBounds({
    origin: 'Indore',
    destination: 'Ujjain',
    routeDistanceKm: 55,
    days: 1,
    travellers: 1,
    accommodationType: 'hostel',
    style: 'budget',
  });
  const baseManaliHotel = computeDynamicBudgetBounds({
    origin: 'Indore',
    destination: 'Manali',
    routeDistanceKm: 950,
    days: 4,
    travellers: 2,
    travellerAges: [30, 30],
    transportMode: 'train',
    accommodationType: 'hotel',
    style: 'balanced',
  });
  const manaliResortFlight = computeDynamicBudgetBounds({
    origin: 'Indore',
    destination: 'Manali',
    routeDistanceKm: 950,
    days: 7,
    travellers: 4,
    travellerAges: [35, 32, 9, 66],
    transportMode: 'flight',
    accommodationType: 'resort',
    style: 'luxury',
    interests: ['adventure', 'food'],
  });
  const lehCostly = computeDynamicBudgetBounds({
    origin: 'Delhi',
    destination: 'Leh',
    routeDistanceKm: 980,
    days: 6,
    travellers: 2,
    accommodationType: 'hotel',
    style: 'balanced',
  });

  assert.ok(shortSoloHostel.minInr >= 1000 && shortSoloHostel.minInr < baseManaliHotel.minInr);
  assert.ok(baseManaliHotel.minInr > 5000);
  assert.ok(manaliResortFlight.minInr > baseManaliHotel.minInr * 2);
  assert.ok(lehCostly.minInr > shortSoloHostel.minInr);
  assert.match(budgetLimitError('4000', baseManaliHotel) || '', /Minimum budget for this trip is ₹/i);
  assert.equal(budgetLimitError(String(baseManaliHotel.minInr), baseManaliHotel), undefined);
  assert.match(budgetLimitError(String(manaliResortFlight.maxInr + 10000), manaliResortFlight) || '', /Maximum realistic budget/i);

  assert.equal(waypointStopError('Ujjain', 0, { waypoints: [{ text: 'Ujjain' }], fromText: 'Indore', toText: 'Manali' }), undefined);
  assert.match(waypointStopError('Indore', 0, { waypoints: [{ text: 'Indore' }], fromText: 'Indore', toText: 'Manali' }) || '', /starting location or destination/);
  assert.match(waypointStopError('Ujjain', 1, { waypoints: [{ text: 'Ujjain' }, { text: 'Ujjain' }], fromText: 'Indore', toText: 'Manali' }) || '', /duplicates/);
});
