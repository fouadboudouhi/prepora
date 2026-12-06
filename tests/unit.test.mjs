// The daily targets, without a browser. Run with `npm test`.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { kept } from '../src/agent.js';
import { changePantry, getPantry, getPlan, planShape, savePlan, settleShopping } from '../src/actions.js';
import { finishCookDay, handyAmount, nextOpen, readySession, sortedTimers } from '../src/cookDay.js';
import { entryFromProduct, lookupProduct, productFrom, validCode } from '../src/barcode.js';
import { calendarText } from '../src/calendar.js';
import { dayIntake, entryFrom, recentFoods, weekIntake } from '../src/foodLog.js';
import { assessDish } from '../src/dish.js';
import { adviceRequest, validAdvice } from '../src/goalAdvice.js';
import { nutritionOf } from '../src/foods.js';
import { GOALS, dailyTargets } from '../src/nutrition.js';
import {
  boxCheck,
  boxLabels,
  buildSlots,
  cookDates,
  freshCookDays,
  FRIDGE_DAYS,
  finishPlan,
  nextStart,
  placeStock,
  repeatPlan,
  shopDate,
  carryOver,
  shoppingCost,
  shoppingList,
  shoppingNotes,
  skipMeal,
  swapChoices,
  swapMeal,
} from '../src/planner.js';
import { blockAlarms, planAlarms } from '../src/push.js';
import { addWeight, mergeWeights, nextAdjustment, weeklyChange } from '../src/trend.js';
import { activityFor, mergeVolumora, readVolumora } from '../src/volumora.js';

const person = { goal: 'keep', sex: 'male', age: 30, height: 180, weight: 80, activity: 'medium' };

test('follows Mifflin-St Jeor with the activity factor, rounded to 50 kcal and 5 g', () => {
  // Resting 1780, times 1.55 is 2759.
  assert.deepEqual(dailyTargets(person), { kcal: 2750, protein: 130, limited: null });
});

test('each goal moves the calories its own way', () => {
  const kcal = (goal) => dailyTargets({ ...person, goal }).kcal;
  assert.equal(kcal('muscle'), 3050);
  assert.equal(kcal('lose'), 2250);
  assert.equal(kcal('cut'), 2450);
  assert.equal(kcal('endurance'), 2750);
  for (const goal of Object.keys(GOALS)) assert.ok(dailyTargets({ ...person, goal }).protein >= 125);
});

test('without a stated sex it takes the middle of both formulas', () => {
  const none = dailyTargets({ ...person, sex: '' }).kcal;
  assert.ok(none < dailyTargets(person).kcal);
  assert.ok(none > dailyTargets({ ...person, sex: 'female' }).kcal);
});

test('a deficit stops at the resting need', () => {
  const small = { goal: 'lose', sex: 'female', age: 30, height: 160, weight: 52, activity: 'low' };
  const result = dailyTargets(small);
  // Resting 1209, need 1692, minus 500 is 1192: below the resting need.
  assert.equal(result.limited, 'floor');
  assert.equal(result.kcal, 1250);
});

test('the floor never goes below the fixed minimum', () => {
  const result = dailyTargets({
    goal: 'lose',
    sex: 'female',
    age: 70,
    height: 150,
    weight: 45,
    activity: 'low',
  });
  assert.ok(result.kcal >= 1200);
});

test('no deficit at all with underweight, other goals stay untouched', () => {
  const thin = { sex: 'male', age: 30, height: 180, weight: 58, activity: 'medium' };
  const keep = dailyTargets({ ...thin, goal: 'keep' }).kcal;
  for (const goal of ['lose', 'cut']) {
    const result = dailyTargets({ ...thin, goal });
    assert.equal(result.limited, 'underweight');
    assert.equal(result.kcal, keep);
  }
  assert.equal(dailyTargets({ ...thin, goal: 'muscle' }).limited, null);
});

test('protein does not grow with body fat', () => {
  const heavy = dailyTargets({ ...person, goal: 'lose', weight: 160 });
  assert.equal(heavy.protein, 180);
  assert.ok(heavy.protein < 160 * 2);
});

test('gives nothing until the answers are complete and believable', () => {
  assert.equal(dailyTargets(), null);
  for (const change of [
    { goal: '' },
    { activity: '' },
    { age: null },
    { age: 17 },
    { age: 101 },
    { height: 90 },
    { weight: 20 },
    { weight: 900 },
    { weight: NaN },
  ])
    assert.equal(dailyTargets({ ...person, ...change }), null, JSON.stringify(change));
});

const food = (name, foodId, grams, packGrams = 0, category = 'Vorrat') => ({
  name,
  food: foodId,
  grams,
  category,
  packGrams,
  per100: { kcal: 0, protein: 0, fat: 0, carbs: 0 },
});
const profile = {
  ...person,
  meals: ['Mittagessen', 'Abendessen'],
  eatDays: 7,
  cookDays: 1,
  freezer: true,
  people: 1,
};
const START = '2026-11-08';
const answer = (recipeOf, recipeOptions = {}) => {
  const slots = buildSlots(profile, START);
  return {
    recipes: [
      {
        id: 'a',
        name: 'Eintopf',
        cookDate: START,
        fridgeDays: 4,
        freezes: true,
        reheat: '',
        ingredients: [food('Hack', 'rinderhack_mager', 4000, 500), food('Reis', 'reis', 2400, 1000)],
        ...recipeOptions,
      },
    ],
    assignments: slots.map((slot) => ({ slot: slot.id, recipeId: recipeOf(slot) })),
    cookDays: [
      {
        date: START,
        minutes: 90,
        steps: [{ recipeId: '', title: 'x', detail: '', timerMinutes: 0, timerName: '' }],
      },
    ],
  };
};

test('the week starts on the next cook day, today when today is the day', () => {
  assert.equal(nextStart(0, '2026-11-03'), '2026-11-08');
  assert.equal(nextStart(0, '2026-11-08'), '2026-11-08');
  assert.equal(nextStart(6, '2026-11-08'), '2026-11-14');
});

test('there is one line per portion, from the day after the cook day', () => {
  const slots = buildSlots(profile, START);
  assert.equal(slots.length, 14);
  assert.deepEqual(slots[0], { id: '1-Mittagessen', date: '2026-11-09', meal: 'Mittagessen' });
  assert.equal(slots.at(-1).date, '2026-11-15');
  assert.equal(buildSlots({ ...profile, eatDays: 5, meals: ['Frühstück'] }, START).length, 5);
  assert.deepEqual(cookDates({ ...profile, cookDays: 2 }, START), [START, '2026-11-12']);
});

test('nothing stands longer than it keeps: the code moves it to the freezer', () => {
  const slots = buildSlots(profile, START);
  const { plan, problems } = finishPlan(
    answer(() => 'a'),
    { profile, slots, start: START }
  );
  assert.deepEqual(problems, []);
  const day = (meal) => Number(meal.id.split('-')[0]);
  assert.ok(plan.meals.filter((meal) => day(meal) <= 4).every((meal) => meal.storage === 'fridge'));
  const frozen = plan.meals.filter((meal) => day(meal) > 4);
  assert.ok(frozen.every((meal) => meal.storage === 'freezer'));
  assert.equal(frozen[0].thawOn, '2026-11-12');
});

test('Claude cannot talk a dish past the limit, and fish keeps what Claude says', () => {
  const slots = buildSlots(profile, START);
  const long = finishPlan(
    answer(() => 'a', { fridgeDays: 30 }),
    { profile, slots, start: START }
  );
  assert.equal(long.plan.recipes[0].fridgeDays, 4);
  const fish = finishPlan(
    answer(() => 'a', { fridgeDays: 2 }),
    { profile, slots, start: START }
  );
  assert.equal(fish.plan.meals.find((meal) => meal.id === '3-Mittagessen').storage, 'freezer');
});

test('without a freezer or with a dish that does not freeze, it goes back to Claude', () => {
  const slots = buildSlots(profile, START);
  const none = finishPlan(
    answer(() => 'a'),
    { profile: { ...profile, freezer: false }, slots, start: START }
  );
  assert.ok(none.problems.some((text) => text.includes('keinen Tiefkühler')));
  const melts = finishPlan(
    answer(() => 'a', { freezes: false }),
    { profile, slots, start: START }
  );
  assert.ok(melts.problems.some((text) => text.includes('nicht einfrieren')));
});

test('a missing meal, an unknown recipe or a cook day without steps goes back to Claude', () => {
  const slots = buildSlots(profile, START);
  const gap = finishPlan(
    answer((slot) => (slot.id === '2-Abendessen' ? 'gibt-es-nicht' : 'a')),
    {
      profile,
      slots,
      start: START,
    }
  );
  assert.ok(gap.problems.some((text) => text.includes('2-Abendessen')));
  const empty = answer(() => 'a');
  empty.cookDays = [];
  assert.ok(finishPlan(empty, { profile, slots, start: START }).problems.length);
});

test('a meal before its cook day is refused', () => {
  const two = { ...profile, cookDays: 2 };
  const slots = buildSlots(two, START);
  const { problems } = finishPlan(
    answer(() => 'a', { cookDate: '2026-11-12' }),
    {
      profile: two,
      slots,
      start: START,
    }
  );
  assert.ok(problems.some((text) => text.includes('erst am')));
});

test('amounts follow the target, within limits, and the app computes the numbers', () => {
  const slots = buildSlots(profile, START);
  const { plan } = finishPlan(
    answer(() => 'a'),
    { profile, slots, start: START }
  );
  const recipe = plan.recipes[0];
  const target = dailyTargets(profile).kcal;
  // Two meals of 40 and 35 % on average make 37.5 % of the day.
  assert.ok(
    Math.abs(recipe.nutrition.kcal - target * 0.375) / (target * 0.375) < 0.05,
    String(recipe.nutrition.kcal)
  );
  assert.equal(recipe.portions, 14);
  assert.equal(recipe.estimated, false);

  const tiny = answer(() => 'a', { ingredients: [food('Reis', 'reis', 100)] });
  const scaled = finishPlan(tiny, { profile, slots, start: START }).plan.recipes[0];
  assert.equal(scaled.ingredients[0].grams, 130, 'a plan far off is not blown up');
});

test('an unknown food uses the estimate and is marked', () => {
  assert.equal(nutritionOf({ food: 'reis', grams: 100 }).kcal, 350);
  assert.equal(nutritionOf({ food: '', grams: 200, per100: { kcal: 100 } }).kcal, 200);
  const slots = buildSlots(profile, START);
  const odd = answer(() => 'a', {
    ingredients: [{ ...food('Exotisch', '', 3000), per100: { kcal: 200, protein: 5, fat: 5, carbs: 30 } }],
  });
  assert.equal(finishPlan(odd, { profile, slots, start: START }).plan.recipes[0].estimated, true);
});

test('the shopping list adds up the same food, in whole packs, and says what stays over', () => {
  const groups = shoppingList({
    recipes: [
      {
        name: 'A',
        ingredients: [
          food('Reis', 'reis', 400, 1000),
          food('Hack', 'rinderhack', 700, 500, 'Fleisch und Fisch'),
        ],
      },
      { name: 'B', ingredients: [food('Basmati', 'reis', 300, 1000), food('Salz', 'gewuerze', 0)] },
    ],
  });
  assert.deepEqual(
    groups.map((group) => group.name),
    ['Fleisch und Fisch', 'Vorrat', 'Prüfen, ob da']
  );
  const [hack] = groups[0].items;
  assert.equal(hack.detail, '2 Packungen à 500 g');
  const reis = groups[1].items;
  assert.equal(reis.length, 1);
  assert.equal(reis[0].detail, '1 Packung à 1 kg');
});

test('what is at home comes off the list, and what the packs leave goes into the next plan', () => {
  const plan = {
    shopOn: '2026-11-07',
    recipes: [
      {
        name: 'A',
        ingredients: [
          food('Reis', 'reis', 400, 1000),
          food('Hack', 'rinderhack', 700, 500, 'Fleisch und Fisch'),
          food('Nudeln', 'nudeln', 300, 500),
        ],
      },
    ],
    pantry: [
      { id: 'reis', name: 'Reis', grams: 600, category: 'Vorrat', since: '2026-10-31' },
      { id: 'nudeln', name: 'Nudeln', grams: 100, category: 'Vorrat', since: '2026-10-31' },
      { id: 'linsen', name: 'Linsen', grams: 250, category: 'Vorrat', since: '2026-10-31' },
      { id: 'pute', name: 'Pute', grams: 300, category: 'Fleisch und Fisch', since: '2026-10-31' },
    ],
  };
  const names = shoppingList(plan).flatMap((group) =>
    group.items.map((item) => `${item.name}: ${item.detail}`)
  );
  // Reis is at home in full, Nudeln partly.
  assert.deepEqual(names, ['Hack: 2 Packungen à 500 g', 'Nudeln: 1 Packung à 500 g, 100 g hast du noch']);
  assert.deepEqual(shoppingNotes(plan), {
    fromHome: [
      { name: 'Reis', grams: 400 },
      { name: 'Nudeln', grams: 100 },
    ],
    left: [
      { name: 'Hack', grams: 300 },
      { name: 'Nudeln', grams: 300 },
    ],
  });
  const next = carryOver(plan, '2026-11-08');
  assert.deepEqual(
    next.map(({ id, grams, since }) => [id, grams, since]),
    [
      ['reis', 200, '2026-10-31'],
      ['rinderhack', 300, '2026-11-07'],
      ['nudeln', 300, '2026-11-07'],
      ['linsen', 250, '2026-10-31'],
    ]
  );
  // Fresh meat from a week before is gone by now; the cupboard stays.
  assert.equal(
    next.some((entry) => entry.id === 'pute'),
    false
  );
  assert.equal(
    carryOver(plan, '2026-11-20').some((entry) => entry.id === 'rinderhack'),
    false
  );
  assert.equal(shoppingCost(plan), 0);
});

// A storage of its own for one test, so the parts that remember things run as they do in the browser.
async function withStorage(run) {
  const kept = new Map();
  globalThis.localStorage = {
    getItem: (key) => (kept.has(key) ? kept.get(key) : null),
    setItem: (key, value) => kept.set(key, String(value)),
    removeItem: (key) => kept.delete(key),
  };
  try {
    await run();
  } finally {
    delete globalThis.localStorage;
  }
}

test('a shop taken as bought by cooking stays bought when the pantry changes, nothing comes in twice', () =>
  withStorage(() => {
    const plan = {
      id: 'p',
      shopOn: '2026-11-07',
      recipes: [{ name: 'A', ingredients: [food('Hack', 'rinderhack', 700, 500, 'Fleisch und Fisch')] }],
      meals: [],
      cookDays: [],
      pantry: [],
    };
    savePlan(plan);
    assert.equal(settleShopping('2026-11-08', { cooking: true }), true);
    const grams = () => getPantry('2026-11-08').find((entry) => entry.id === 'rinderhack')?.grams;
    assert.equal(grams(), 300);
    changePantry([{ name: 'Olivenöl', grams: 500 }], '2026-11-08');
    assert.equal(getPlan().settled, true);
    assert.deepEqual(getPlan().pantry, []);
    assert.equal(settleShopping('2026-11-08', { cooking: true }), false);
    assert.equal(grams(), 300);
  }));

test('freezer portions take the last meals of the week', () => {
  const slots = buildSlots(profile, START);
  const stock = [{ id: 's', name: 'Curry', portions: 3, nutrition: null }];
  const placed = placeStock(slots, stock);
  assert.deepEqual(placed.used, ['s']);
  assert.equal(placed.slots.filter((slot) => slot.stock).length, 3);
  assert.equal(placed.slots.at(-1).stock.name, 'Curry');
  assert.equal(placed.slots[0].stock, undefined);
  assert.equal(
    placeStock(slots, [{ id: 'x', name: 'y', portions: 1 }], 2).slots.filter((s) => s.stock).length,
    0
  );
});

test('a stock meal needs no recipe from Claude', () => {
  const placed = placeStock(buildSlots(profile, START), [{ id: 's', name: 'Curry', portions: 2 }]);
  const stockIds = new Set(placed.slots.filter((slot) => slot.stock).map((slot) => slot.id));
  const raw = answer(() => 'a');
  raw.assignments = raw.assignments.filter((entry) => !stockIds.has(entry.slot));
  const { problems, plan } = finishPlan(raw, { profile, slots: placed.slots, start: START });
  assert.deepEqual(problems, []);
  assert.equal(plan.meals.filter((meal) => meal.stock).length, 2);
});

test('boxes per cook day name the place and the days', () => {
  const slots = buildSlots(profile, START);
  const { plan } = finishPlan(
    answer(() => 'a'),
    { profile, slots, start: START }
  );
  const labels = boxLabels(plan, START);
  assert.deepEqual(
    labels.map((label) => [label.storage, label.count]),
    [
      ['fridge', 8],
      ['freezer', 6],
    ]
  );
  assert.ok(labels[0].days.includes('Mo'));
});

test('a repeated week has new dates, nothing eaten and no cost', () => {
  const slots = buildSlots(profile, START);
  const { plan } = finishPlan(
    answer(() => 'a'),
    { profile, slots, start: START }
  );
  plan.meals[0].eaten = '2026-11-09';
  plan.meals[0].rating = 'love';
  plan.cookDays[0].done = true;
  const next = repeatPlan(plan, '2026-11-15');
  assert.equal(next.start, '2026-11-15');
  assert.equal(next.recipes[0].cookDate, '2026-11-15');
  assert.equal(next.meals[0].date, '2026-11-16');
  assert.equal(next.meals[0].eaten, undefined);
  assert.equal(next.cookDays[0].done, undefined);
  assert.equal(next.cookDays[0].date, '2026-11-15');
});

test('reminders cover thawing, never the past', () => {
  const slots = buildSlots(profile, START);
  const { plan } = finishPlan(
    answer(() => 'a'),
    { profile, slots, start: START }
  );
  const alarms = planAlarms(plan, () => 'Eintopf', Date.parse('2026-11-01T00:00:00'));
  const thaw = alarms.filter((alarm) => alarm.id.startsWith('thaw-'));
  assert.equal(thaw.length, 6);
  assert.match(thaw[0].body, /Eintopf/);
  assert.equal(planAlarms(plan, () => '', Date.parse('2027-01-01T00:00:00')).length, 0);
});

test('Volumora data becomes weight and activity', () => {
  const now = Date.parse('2026-11-03T12:00:00Z');
  const found = readVolumora(
    {
      body: [
        { date: '2026-10-01T10:00:00Z', weight: 80 },
        { date: '2026-10-30T10:00:00Z', weight: 82 },
        { date: '2026-11-01T10:00:00Z', weight: '' },
      ],
      history: [
        ...Array.from({ length: 12 }, () => ({ finishedAt: '2026-10-20T10:00:00Z' })),
        { finishedAt: '2026-01-20T10:00:00Z' },
      ],
    },
    now
  );
  assert.equal(found.weight, 82);
  assert.equal(found.sessionsPerWeek, 3);
  assert.equal(activityFor(found.sessionsPerWeek), 'medium');
  assert.equal(activityFor(5), 'medium', 'training five times a week beside a desk job');
  assert.equal(activityFor(6), 'high');
  assert.equal(activityFor(0), 'low');
  assert.equal(activityFor(null), null);
  assert.equal(readVolumora(undefined, now).weight, null);
});

test('Volumora does not overwrite a newer entry or a chosen activity', () => {
  const found = { weight: 82, weightAt: 1000, sessionsPerWeek: 6 };
  assert.deepEqual(mergeVolumora({ weight: null, activity: '' }, found), {
    weight: 82,
    weightAt: 1000,
    weightFrom: 'volumora',
    activity: 'high',
    activityFrom: 'volumora',
    trainingsPerWeek: 6,
  });
  assert.equal(
    mergeVolumora({ weight: 80, weightAt: 2000, activity: 'low', trainingsPerWeek: 6 }, found),
    null
  );
  assert.equal(
    mergeVolumora(
      { weight: 82, weightAt: 1000, activity: 'high', activityFrom: 'volumora', trainingsPerWeek: 6 },
      found
    ),
    null
  );
});

test('the goal advice gets the wish, the body, the training and every possible target, never the health note', () => {
  const profile = {
    goal: 'muscle',
    sex: 'male',
    age: 31,
    height: 184,
    weight: 89,
    activity: 'high',
    trainingsPerWeek: 3,
    health: 'Nimmt Blutverdünner',
    weights: [],
  };
  const text = adviceRequest('Bauch weg, Muskeln behalten', profile);
  assert.match(text, /^Was ich will: Bauch weg, Muskeln behalten/);
  assert.match(text, /Alter 31, Größe 184 cm, Gewicht 89 kg, Geschlecht männlich, BMI 26,3/);
  assert.match(text, /im Schnitt 3 pro Woche/);
  assert.match(text, /Jetzt eingestellt: Muskelaufbau, Bewegung Viel/);
  assert.match(
    text,
    /Muskelaufbau: Wenig 2\.950 kcal \/ 180 g Eiweiß, Mittel 3\.250 kcal \/ 180 g Eiweiß, Viel 3\.600 kcal/
  );
  assert.match(text, /Definition: Wenig 2\.350 kcal \/ 195 g Eiweiß/);
  assert.doesNotMatch(text, /Blutverdünner/);
  assert.match(adviceRequest('Abnehmen', { sex: '', weights: [] }), /noch keine Kalorien/);

  assert.deepEqual(validAdvice({ goal: 'cut', activity: 'medium', reason: '', assumption: '' })?.goal, 'cut');
  assert.equal(validAdvice({ goal: 'bulk', activity: 'medium' }), null);
  assert.equal(validAdvice({ goal: 'cut', activity: 'extreme' }), null);
});

const DAY_MS = 86400000;
const NOW = Date.parse('2026-11-03T12:00:00Z');
const curve = (perWeek, days = 21) =>
  Array.from({ length: days / 3 + 1 }, (_, index) => ({
    at: NOW - days * DAY_MS + index * 3 * DAY_MS,
    weight: 80 + (perWeek / 7) * index * 3,
  }));

test('weight trend: a straight line in kilograms per week, not from too little data', () => {
  assert.ok(Math.abs(weeklyChange(curve(0.5), NOW) - 0.5) < 0.001);
  assert.equal(weeklyChange(curve(0.5).slice(-2), NOW), null, 'two entries say nothing');
  assert.equal(weeklyChange(curve(0.5, 9), NOW), null, 'nine days say nothing');
});

test('weight entries: one per day, the last word counts, nonsense stays out', () => {
  let list = addWeight([], 8, NOW);
  assert.deepEqual(list, []);
  list = addWeight(list, 80, NOW);
  list = addWeight(list, 80.5, NOW + 1000);
  assert.deepEqual(list, [{ at: NOW + 1000, weight: 80.5 }]);
  assert.equal(mergeWeights(list, []), null);
  assert.equal(mergeWeights(list, [{ at: NOW, weight: 90 }]), null, 'the same day is not news');
  assert.equal(mergeWeights(list, [{ at: NOW - DAY_MS, weight: 79 }]).length, 2);
});

test('the target follows the real curve: small steps, seldom, inside the limits', () => {
  const base = { goal: 'muscle', weights: curve(0), kcalAdjust: 0 };
  const change = nextAdjustment(base, NOW);
  // Expected +0.25 kg, actual 0: about 275 kcal short, one step is at most 200.
  assert.equal(change.kcalAdjust, 200);
  assert.match(change.adjustNote, /\+200 kcal/);

  assert.equal(nextAdjustment({ ...base, adjustAt: NOW - 3 * DAY_MS }, NOW), null, 'not again so soon');
  assert.equal(nextAdjustment({ ...base, weights: curve(0.25) }, NOW), null, 'the curve fits');
  assert.equal(nextAdjustment({ ...base, weights: [] }, NOW), null);
  assert.equal(nextAdjustment({ ...base, kcalAdjust: 500 }, NOW), null, 'never past the total limit');

  const dieting = nextAdjustment({ goal: 'lose', weights: curve(-1.2) }, NOW);
  assert.ok(dieting.kcalAdjust > 0, 'losing too fast means more food');
});

test('an adjustment cannot push a diet through the floor', () => {
  const small = { goal: 'lose', sex: 'female', age: 30, height: 160, weight: 52, activity: 'low' };
  assert.equal(dailyTargets({ ...small, kcalAdjust: -500 }).kcal, 1250);
  assert.equal(dailyTargets({ ...small, kcalAdjust: -500 }).limited, 'floor');
  const plain = dailyTargets(person).kcal;
  assert.equal(dailyTargets({ ...person, kcalAdjust: 200 }).kcal, plain + 200);
  const thin = { goal: 'lose', sex: 'male', age: 30, height: 180, weight: 58, activity: 'medium' };
  assert.equal(dailyTargets({ ...thin, kcalAdjust: -300 }).kcal, dailyTargets(thin).kcal);
});

test('a dish photo only gives a number when it is worth one', () => {
  const dish = {
    isFood: true,
    dish: 'Lasagne',
    confidence: 'mittel',
    reason: '',
    portion: 'normal',
    kcalLow: 604,
    kcalHigh: 796,
    protein: 30.4,
    components: ['Nudeln'],
  };
  assert.deepEqual(assessDish(dish), {
    kind: 'estimate',
    dish: 'Lasagne',
    low: 600,
    high: 800,
    middle: 700,
    protein: 30,
    confidence: 'mittel',
    portion: 'normal',
    components: ['Nudeln'],
  });
  assert.equal(assessDish({ ...dish, confidence: 'niedrig' }).kind, 'unsure');
  assert.equal(
    assessDish({ ...dish, kcalLow: 300, kcalHigh: 900 }).kind,
    'unsure',
    'too wide to be an estimate'
  );
  assert.equal(assessDish({ ...dish, kcalLow: 0 }).kind, 'unsure');
  assert.equal(assessDish({ ...dish, kcalHigh: 100 }).kind, 'unsure');
  assert.equal(assessDish({ ...dish, isFood: false }).kind, 'notfood');
  assert.equal(assessDish(null).kind, 'notfood');
});

const skipPlan = (overrides = {}, mealOverrides = {}) => ({
  people: 1,
  recipes: [{ id: 'a', name: 'Chili', cookDate: '2026-11-08', fridgeDays: 4, freezes: true, ...overrides }],
  meals: [
    { id: 'm', date: '2026-11-10', meal: 'Mittagessen', recipeId: 'a', storage: 'fridge', ...mealOverrides },
  ],
  cookDays: [{ date: '2026-11-08', done: true }],
});
const on = { today: '2026-11-10', freezer: true };

test('"Heute nicht": freezer when it freezes, tomorrow when it keeps, a clear word when neither', () => {
  let plan = skipPlan();
  assert.equal(skipMeal(plan, 'm', on).outcome, 'frozen');
  assert.equal(plan.meals[0].skipped, true);

  plan = skipPlan({ freezes: false });
  assert.equal(skipMeal(plan, 'm', on).outcome, 'moved');
  assert.equal(plan.meals[0].date, '2026-11-11');

  plan = skipPlan({ freezes: false, fridgeDays: 2 });
  assert.equal(skipMeal(plan, 'm', on).outcome, 'expired');
  assert.equal(plan.meals[0].skipped, true);

  plan = skipPlan();
  assert.equal(skipMeal(plan, 'm', { ...on, freezer: false }).outcome, 'moved', 'no freezer at home');

  plan = skipPlan();
  plan.cookDays[0].done = false;
  assert.equal(skipMeal(plan, 'm', on).outcome, 'dropped', 'not cooked yet');
});

test('"Heute nicht": a thawed box never goes back into the freezer and only moves once', () => {
  const plan = skipPlan({}, { storage: 'freezer' });
  assert.equal(skipMeal(plan, 'm', on).outcome, 'moved');
  assert.equal(skipMeal(plan, 'm', { ...on, today: '2026-11-11' }).outcome, 'expired');
});

test('"Anderes Gericht": cooked dishes swap places with today, only where both keep', () => {
  const plan = {
    people: 1,
    recipes: [
      { id: 'a', name: 'Chili', cookDate: '2026-11-08', fridgeDays: 4 },
      { id: 'b', name: 'Curry', cookDate: '2026-11-08', fridgeDays: 4 },
      { id: 'c', name: 'Lachs', cookDate: '2026-11-08', fridgeDays: 2 },
      { id: 'd', name: 'Suppe', cookDate: '2026-11-12', fridgeDays: 4 },
    ],
    meals: [
      { id: 'm1', date: '2026-11-10', meal: 'Mittagessen', recipeId: 'a', storage: 'fridge' },
      { id: 'm2', date: '2026-11-10', meal: 'Abendessen', recipeId: 'b', storage: 'fridge' },
      { id: 'm3', date: '2026-11-11', meal: 'Mittagessen', recipeId: 'b', storage: 'fridge' },
      {
        id: 'm4',
        date: '2026-11-10',
        meal: 'Abendessen',
        recipeId: 'c',
        storage: 'fridge',
        eaten: '2026-11-10',
      },
      { id: 'm5', date: '2026-11-13', meal: 'Mittagessen', recipeId: 'd', storage: 'fridge' },
      {
        id: 'm6',
        date: '2026-11-14',
        meal: 'Mittagessen',
        recipeId: 'b',
        storage: 'freezer',
        thawOn: '2026-11-13',
      },
      { id: 'm7', date: '2026-11-13', meal: 'Abendessen', recipeId: 'a', storage: 'fridge' },
    ],
    cookDays: [
      { date: '2026-11-08', done: true },
      { date: '2026-11-12', done: false },
    ],
  };
  const today = '2026-11-10';
  // One box per dish, the earliest; not eaten ones, not uncooked, not frozen, not the same dish.
  assert.deepEqual(
    swapChoices(plan, 'm1', today).map((meal) => meal.id),
    ['m2']
  );
  const result = swapMeal(plan, 'm1', 'm2', today);
  assert.equal(result.other.id, 'm2');
  assert.deepEqual(
    plan.meals.slice(0, 2).map((meal) => [meal.id, meal.meal]),
    [
      ['m2', 'Mittagessen'],
      ['m1', 'Abendessen'],
    ],
    'the list keeps the order of the day'
  );
  assert.equal(swapMeal(plan, 'm1', 'm5', today), null, 'not cooked yet');

  // Today's box must keep until the other day: Lachs holds 2 days, so it cannot go to the 11th.
  plan.meals.push({ id: 'm8', date: '2026-11-10', meal: 'Snack', recipeId: 'c', storage: 'fridge' });
  assert.deepEqual(
    swapChoices(plan, 'm8', today).map((meal) => meal.id),
    ['m2', 'm1']
  );
  plan.meals[0].date = '2026-11-11';
  plan.meals[1].date = '2026-11-11';
  assert.deepEqual(swapChoices(plan, 'm8', today), []);

  // A thawed box may go to tomorrow once.
  const thawed = {
    id: 't',
    date: today,
    meal: 'Mittagessen',
    recipeId: 'a',
    storage: 'freezer',
    thawOn: '2026-11-09',
  };
  plan.meals.push(thawed);
  assert.ok(swapMeal(plan, 't', 'm2', today));
  assert.equal(thawed.date, '2026-11-11');
  assert.equal(thawed.moved, true);
});

// The app as the screens use it, with a storage of its own and a fake Claude that gives the answers in turn, the last
// one again and again. What was sent to Claude is kept to look at.
async function withApp(answers, run) {
  const real = { fetch: globalThis.fetch, storage: globalThis.localStorage };
  const kept = new Map();
  const sent = [];
  globalThis.localStorage = {
    getItem: (key) => (kept.has(key) ? kept.get(key) : null),
    setItem: (key, value) => kept.set(key, String(value)),
    removeItem: (key) => kept.delete(key),
  };
  globalThis.fetch = async (url, options = {}) => {
    if (!String(url).endsWith('/v1/ai/messages')) return new Response('{}', { status: 200 });
    sent.push(JSON.parse(options.body));
    const delta = {
      type: 'text_delta',
      text: JSON.stringify(answers.length > 1 ? answers.shift() : answers[0]),
    };
    const stream = [
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta },
      { type: 'message_delta', delta: { stop_reason: 'end_turn' } },
    ];
    return new Response(stream.map((event) => `data: ${JSON.stringify(event)}\n`).join(''), { status: 200 });
  };
  try {
    return await run(sent);
  } finally {
    globalThis.fetch = real.fetch;
    if (real.storage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = real.storage;
  }
}

// A plan in the middle of its run: Chili is cooked and partly eaten, Curry is cooked tomorrow. Dates follow today,
// because the app reads the clock itself.
async function midWeek({ settled = true } = {}) {
  const { localDay } = await import('../src/planner.js');
  const today = localDay();
  const day = (offset) => {
    const at = new Date(`${today}T12:00:00`);
    at.setDate(at.getDate() + offset);
    return localDay(at);
  };
  const item = (name, foodId, grams) => ({ ...food(name, foodId, grams), packEuro: 1 });
  const box = (id, offset, meal, recipeId, more = {}) => ({
    id,
    date: day(offset),
    meal,
    recipeId,
    storage: 'fridge',
    ...more,
  });
  const step = (recipeId, title) => ({
    recipeId,
    title,
    detail: '',
    uses: [],
    doneWhen: '',
    timerMinutes: 0,
    timerName: '',
    timerThen: '',
  });
  const nutrition = { kcal: 700, protein: 40, fat: 25, carbs: 70 };
  const plan = {
    id: 'week-1',
    start: day(-3),
    shopOn: day(-4),
    days: 6,
    people: 1,
    createdAt: '2026-11-01T10:00:00.000Z',
    stockUsed: [],
    fillers: [],
    pantry: [],
    ...(settled ? { settled: true } : {}),
    recipes: [
      {
        id: 'a',
        name: 'Chili',
        cookDate: day(-3),
        fridgeDays: 4,
        freezes: true,
        reheat: '',
        twists: [],
        portions: 8,
        nutrition,
        ingredients: [item('Hack', 'rinderhack', 500), item('Reis', 'reis', 400)],
      },
      {
        id: 'b',
        name: 'Curry',
        cookDate: day(1),
        fridgeDays: 4,
        freezes: true,
        reheat: '',
        twists: [],
        portions: 4,
        nutrition: { ...nutrition, kcal: 600 },
        ingredients: [item('Reis', 'reis', 400)],
      },
    ],
    meals: [
      box('1-Mittagessen', -2, 'Mittagessen', 'a', { eaten: day(-2) }),
      box('1-Abendessen', -2, 'Abendessen', 'a', { eaten: day(-2), rating: 'love' }),
      box('2-Mittagessen', -1, 'Mittagessen', 'a', { eaten: day(-1), rating: 'okay' }),
      box('2-Abendessen', -1, 'Abendessen', 'a'),
      box('3-Mittagessen', 0, 'Mittagessen', 'a', { eaten: day(0) }),
      box('3-Abendessen', 0, 'Abendessen', 'a', { moved: true }),
      box('4-Mittagessen', 1, 'Mittagessen', 'a'),
      box('4-Abendessen', 1, 'Abendessen', 'a', { missed: true }),
      box('5-Mittagessen', 2, 'Mittagessen', 'b'),
      box('5-Abendessen', 2, 'Abendessen', 'b'),
      box('6-Mittagessen', 3, 'Mittagessen', 'b'),
      box('6-Abendessen', 3, 'Abendessen', 'b'),
    ],
    cookDays: [
      {
        date: day(-3),
        done: true,
        minutes: 60,
        equipment: ['Topf'],
        steps: [{ ...step('a', 'Chili'), id: 's1' }],
      },
      { date: day(1), minutes: 45, equipment: ['Pfanne'], steps: [{ ...step('b', 'Curry'), id: 's1' }] },
    ],
  };
  const answer = {
    fillers: [],
    recipes: [
      {
        id: 'c',
        name: 'Pasta',
        cookDate: day(1),
        fridgeDays: 4,
        freezes: true,
        reheat: '',
        twists: [],
        ingredients: [
          item('Nudeln', 'nudeln', 400),
          item('Reis', 'reis', 200),
          item('Hack', 'rinderhack', 300),
        ],
      },
    ],
    assignments: plan.meals.slice(8).map((meal) => ({ slot: meal.id, recipeId: 'c' })),
    cookDays: [{ date: day(1), minutes: 50, equipment: ['Großer Topf'], steps: [step('c', 'Pasta')] }],
  };
  // The profile has another shape than the plan on purpose: the swap must keep the plan's.
  const person = { meals: ['Mittagessen', 'Abendessen'], eatDays: 7, cookDays: 2, cookWeekday: 0, people: 1 };
  return { plan, answer, person, day, today, step };
}

test('swapping a dish changes the running plan: eaten, rated and cooked stays, past days count the same', async () => {
  const { plan, answer, person, day } = await midWeek();
  await withApp([answer], async (sent) => {
    const { write } = await import('../src/store.js');
    const actions = await import('../src/actions.js');
    const { runTool } = await import('../src/agentTools.js');
    write('profile', person);
    write('plan', plan);
    const counted = (offset) =>
      dayIntake(day(offset), [actions.getPlan(), ...actions.getHistory()], actions.getAllExtras()).total;
    const before = [-2, -1, 0].map(counted);

    await actions.replaceRecipe('b');
    assert.equal(actions.planning.error, null);
    const after = actions.getPlan();
    assert.deepEqual(
      [after.id, after.start, after.days, after.shopOn, after.people],
      [plan.id, plan.start, plan.days, plan.shopOn, plan.people]
    );
    assert.deepEqual(
      after.meals.slice(0, 8),
      plan.meals.slice(0, 8),
      'every box of the cooked dish as it was'
    );
    assert.deepEqual(
      after.meals.slice(8).map(({ id, date, meal, recipeId }) => [id, date, meal, recipeId]),
      plan.meals.slice(8).map(({ id, date, meal }) => [id, date, meal, 'c'])
    );
    assert.deepEqual(
      after.recipes.map((recipe) => [recipe.id, recipe.cookDate, recipe.portions]),
      [
        ['a', day(-3), 8],
        ['c', day(1), 4],
      ]
    );
    assert.deepEqual(after.cookDays[0], plan.cookDays[0], 'a cook day that is done stays as it was');
    assert.equal(after.cookDays.length, 2);
    assert.equal(after.cookDays[1].date, day(1));
    assert.ok(!after.cookDays[1].done);
    assert.deepEqual(after.cookDays[1].equipment, ['Großer Topf']);
    assert.deepEqual(
      after.cookDays[1].steps.map((entry) => entry.title),
      ['Pasta']
    );
    assert.deepEqual(actions.getHistory(), [], 'the plan runs on, nothing goes to the earlier plans');
    assert.deepEqual([-2, -1, 0].map(counted), before, 'past days count the same');

    // Claude is asked in the plan's own shape, for the open boxes of the dish only.
    const asked = sent[0].messages[0].content;
    assert.match(asked, new RegExp(`Kochtage: ${day(1)},`));
    assert.match(asked, /Zeitraum: 6 Tage/);
    assert.match(asked, /5-Mittagessen: /);
    assert.doesNotMatch(asked, /1-Mittagessen: /);

    // A dish that is cooked stays: nothing is asked, nothing changes, and the assistant hears why.
    const now = actions.getPlan();
    await actions.replaceRecipe('a');
    assert.equal(sent.length, 1);
    assert.deepEqual(actions.getPlan(), now);
    assert.match((await runTool('replace_dish', { recipeId: 'a' })).error, /gekocht/);
    assert.equal(sent.length, 1);
  });
});

test('swapping a dish keeps the shop: ticks stay, what is missing is on the list, nothing is booked twice', async () => {
  const open = (shoppingListOf, checked) =>
    shoppingListOf
      .flatMap((group) => group.items)
      .filter((item) => !checked[item.id])
      .map((item) => [item.id, item.detail]);

  // After the shop: everything was bought, the leftovers are at home already.
  const after = await midWeek();
  await withApp([after.answer], async () => {
    const { read, write } = await import('../src/store.js');
    const actions = await import('../src/actions.js');
    const home = [
      { id: 'rinderhack', name: 'Hack', grams: 100, category: 'Vorrat', since: after.day(-4) },
      { id: 'reis', name: 'Reis', grams: 50, category: 'Vorrat', since: after.day(-4) },
    ];
    write('profile', after.person);
    write('plan', after.plan);
    write('pantry', home);
    write('shop', { rinderhack: true, reis: true });

    await actions.replaceRecipe('b');
    assert.equal(actions.planning.error, null);
    const plan = actions.getPlan();
    assert.equal(plan.settled, true);
    assert.deepEqual(actions.getHistory(), []);
    // Reis: 200 g less than bought, so at home now. Hack: 300 g more, 100 g come from home, 200 g are to buy.
    assert.deepEqual(open(shoppingList(plan), read('shop', {})), [
      ['rinderhack', '200 g'],
      ['nudeln', '400 g'],
    ]);
    assert.equal(read('shop', {}).reis, true, 'a line that is bought stays ticked');
    const pantry = actions.getPantry().map(({ id, grams }) => [id, grams]);
    assert.deepEqual(pantry, [['reis', 250]]);

    // The shop is not booked again, and correcting the pantry does not open it.
    assert.equal(actions.settleShopping(), false);
    actions.changePantry([{ name: 'Olivenöl', grams: 500 }]);
    assert.equal(actions.getPlan().settled, true);
    assert.deepEqual(actions.getPlan().pantry, plan.pantry);
    assert.deepEqual(
      actions.getPantry().map(({ id, grams }) => [id, grams]),
      [...pantry, ['olivenoel', 500]]
    );
  });

  // Before the shop: the list follows the plan; a line in the cart that now needs more opens again.
  const before = await midWeek({ settled: false });
  await withApp([before.answer], async () => {
    const { read, write } = await import('../src/store.js');
    const actions = await import('../src/actions.js');
    const home = [{ id: 'reis', name: 'Reis', grams: 100, category: 'Vorrat', since: before.day(-4) }];
    write('profile', before.person);
    write('plan', { ...before.plan, pantry: home });
    write('pantry', home);
    write('shop', { rinderhack: true, reis: true });

    await actions.replaceRecipe('b');
    assert.equal(actions.planning.error, null);
    const plan = actions.getPlan();
    assert.ok(!plan.settled);
    assert.deepEqual(actions.getPantry(), home, 'the shop is not done, so nothing comes home yet');
    // Reis in the cart: 700 g bought for 800 g, now 600 g are needed. What is in the cart counts as at home.
    assert.deepEqual(
      plan.pantry.map(({ id, grams }) => [id, grams]),
      [['reis', 800]]
    );
    assert.deepEqual(open(shoppingList(plan), read('shop', {})), [
      ['rinderhack', '800 g'],
      ['nudeln', '400 g'],
    ]);
    assert.equal(read('shop', {}).reis, true);

    // The shop is done: the rice bought for the old dish is booked, not lost.
    write('shop', { ...read('shop', {}), rinderhack: true, nudeln: true });
    assert.equal(actions.settleShopping(), true);
    assert.deepEqual(
      actions.getPantry().map(({ id, grams }) => [id, grams]),
      [['reis', 200]]
    );
  });

  // Two swaps after the shop: a rest the first swap put on the list and that was not bought is no food at home.
  const twice = await midWeek();
  const salad = {
    ...twice.answer,
    recipes: [
      {
        ...twice.answer.recipes[0],
        id: 'e',
        name: 'Salat',
        ingredients: [twice.answer.recipes[0].ingredients[0]],
      },
    ],
    assignments: twice.answer.assignments.map((entry) => ({ ...entry, recipeId: 'e' })),
    cookDays: [{ ...twice.answer.cookDays[0], steps: [twice.step('e', 'Salat')] }],
  };
  await withApp([twice.answer, salad], async () => {
    const { read, write } = await import('../src/store.js');
    const actions = await import('../src/actions.js');
    write('profile', twice.person);
    write('plan', twice.plan);
    write('pantry', [
      { id: 'rinderhack', name: 'Hack', grams: 100, category: 'Vorrat', since: twice.day(-4) },
    ]);
    write('shop', { rinderhack: true, reis: true });

    await actions.replaceRecipe('b');
    assert.deepEqual(open(shoppingList(actions.getPlan()), read('shop', {}))[0], ['rinderhack', '200 g']);
    await actions.replaceRecipe('c');
    assert.equal(actions.planning.error, null);
    // Of the Hack only the 100 g taken from home come back; the 200 g on the list were never bought.
    assert.deepEqual(actions.getPantry().find((entry) => entry.id === 'rinderhack')?.grams, 100);
  });
});

test('swapping a dish keeps the steps of the other dishes of its cook day', async () => {
  const { plan, answer, person, day, step } = await midWeek();
  const bowl = { ...plan.recipes[1], id: 'd', name: 'Bowl', portions: 1 };
  const shared = {
    ...plan,
    recipes: [...plan.recipes, bowl],
    meals: plan.meals.map((meal) => (meal.id === '6-Abendessen' ? { ...meal, recipeId: 'd' } : meal)),
    cookDays: [
      plan.cookDays[0],
      {
        ...plan.cookDays[1],
        equipment: ['Pfanne', 'Schüssel'],
        steps: [
          { ...step('b', 'Curry'), id: 's1' },
          { ...step('d', 'Bowl'), id: 's2' },
        ],
      },
    ],
  };
  // Claude echoes the done day from the old plan first and leaves the Bowl out of the swap day.
  const echoed = {
    ...answer,
    assignments: answer.assignments.slice(0, 3),
    cookDays: [{ ...plan.cookDays[0], steps: [step('a', 'Chili')] }, ...answer.cookDays],
  };
  await withApp([echoed], async () => {
    const { write } = await import('../src/store.js');
    const actions = await import('../src/actions.js');
    write('profile', person);
    write('plan', shared);
    await actions.replaceRecipe('b');
    assert.equal(actions.planning.error, null);
    const after = actions.getPlan();
    assert.deepEqual(after.cookDays[0], shared.cookDays[0]);
    const swapDay = after.cookDays[1];
    assert.equal(swapDay.date, day(1));
    assert.deepEqual(
      swapDay.steps.map((entry) => [entry.recipeId, entry.title]),
      [
        ['c', 'Pasta'],
        ['d', 'Bowl'],
      ]
    );
    assert.equal(new Set(swapDay.steps.map((entry) => entry.id)).size, 2, 'every step keeps its own id');
    assert.deepEqual(swapDay.equipment, ['Großer Topf', 'Pfanne', 'Schüssel']);
    assert.equal(swapDay.minutes, 50);
  });
});

test('a swapped dish is only left out of this plan, and the assistant is told so', async () => {
  const { plan, answer, person } = await midWeek();
  await withApp([answer], async (sent) => {
    const { write } = await import('../src/store.js');
    const actions = await import('../src/actions.js');
    const { TOOLS, runTool } = await import('../src/agentTools.js');
    write('profile', person);
    write('plan', plan);
    write('taste', { never: ['Fisch'] });
    const tool = TOOLS.find((entry) => entry.name === 'replace_dish');
    assert.doesNotMatch(tool.description, /Nie wieder/);
    assert.match(tool.description, /nur in diesem Plan/);

    const result = await runTool('replace_dish', { recipeId: 'b' });
    assert.equal(result.done, true);
    assert.match(result.note, /nur in diesem Plan/);
    assert.match(
      sent[0].messages[0].content,
      /Nie wieder: Fisch, Curry\./,
      'Claude leaves it out of this plan'
    );
    assert.deepEqual(actions.getTaste(), { never: ['Fisch'] }, 'nothing is kept for later plans');
  });
});

test('one shop a week: last shop day before cooking, with fillers, staples and supplements', () => {
  assert.equal(shopDate({ shopWeekday: 6 }, START), '2026-11-07');
  assert.equal(shopDate({ shopWeekday: 0 }, START), START, 'on the cook day itself');
  const plan = {
    recipes: [
      {
        name: 'A',
        ingredients: [food('Salz', 'gewuerze', 5), { ...food('Reis', 'reis', 400, 1000), packEuro: 2 }],
      },
    ],
    fillers: [
      {
        name: 'F',
        ingredients: [
          { ...food('Skyr', 'skyr', 1200, 500, 'Kühlregal'), packEuro: 1.5 },
          { ...food('Banane', 'banane', 700), packEuro: 2 },
        ],
      },
    ],
  };
  const groups = shoppingList(plan, [{ id: 'k', name: 'Kreatin' }]);
  const names = groups.map((group) => group.name);
  assert.deepEqual(names, ['Vorrat', 'Prüfen, ob da', 'Supplements', 'Optional']);
  assert.equal(groups[3].items.find((item) => item.name === 'Skyr').detail, '3 Packungen à 500 g, für Snack');
  assert.equal(groups[1].items[0].name, 'Salz');
  assert.equal(groups[2].items[0].id, 'supplement-k');
  // The price is what the boxes need; fillers are counted apart.
  assert.equal(shoppingCost(plan), 2);
  assert.equal(shoppingCost(plan, { optional: true }), Math.round(4.5 + 2));
  // A twist ingredient is optional too, unless a dish needs the same food anyway.
  const twist = {
    recipes: [{ name: 'B', ingredients: [{ ...food('Zitrone (Twist)', 'zitrone', 100), packEuro: 1 }] }],
  };
  assert.equal(shoppingList(twist).at(-1).name, 'Optional');
});

test('the budget goes back to Claude only when it is clearly missed', () => {
  const slots = buildSlots(profile, START);
  const dear = answer(() => 'a', {
    ingredients: [
      { ...food('Hack', 'rinderhack_mager', 4000, 500), packEuro: 5 },
      food('Reis', 'reis', 2400, 1000),
    ],
  });
  const over = finishPlan(dear, { profile: { ...profile, budget: 20 }, slots, start: START });
  assert.ok(over.plan.cost > 24);
  assert.ok(over.problems.some((text) => text.includes('Budget')));
  assert.deepEqual(
    finishPlan(dear, { profile: { ...profile, budget: 500 }, slots, start: START }).problems,
    []
  );
  assert.deepEqual(finishPlan(dear, { profile, slots, start: START }).problems, []);
});

test('each box of a dish gets its turn with a twist, and fillers get numbers per serving', () => {
  const slots = buildSlots(profile, START);
  const raw = answer(() => 'a', { twists: ['Mit Limette', 'Mit Joghurt'] });
  raw.fillers = [
    { id: 'f', name: 'Skyr', when: 'Frühstück', servings: 7, ingredients: [food('Skyr', 'skyr', 1400, 500)] },
  ];
  const { plan } = finishPlan(raw, { profile, slots, start: START });
  assert.equal(plan.meals[0].twist, 'Mit Limette');
  assert.equal(plan.meals[1].twist, 'Mit Joghurt');
  assert.equal(plan.meals[2].twist, 'Mit Limette');
  assert.deepEqual(plan.fillers[0].nutrition, { kcal: 130, protein: 22, fat: 0, carbs: 8 });
});

test('the boxes are counted before the cook day, and a shortage is named', () => {
  const slots = buildSlots(profile, START);
  const { plan } = finishPlan(
    answer(() => 'a'),
    { profile, slots, start: START }
  );
  assert.deepEqual(boxCheck(plan, START, 10), { total: 14, frozen: 6, short: 4 });
  assert.equal(boxCheck(plan, START, null).short, 0);
  assert.equal(boxCheck(plan, START, 0).short, 14);
});

test('a second cook day follows the chosen weekday', () => {
  assert.deepEqual(cookDates({ cookDays: 2, cookWeekday2: 3 }, START), [START, '2026-11-11']);
  assert.deepEqual(cookDates({ cookDays: 2, cookWeekday2: 0 }, START), [START, '2026-11-15']);
});

test('cook days spread over a plan of any length, and without a freezer there are enough of them', () => {
  assert.deepEqual(cookDates({ cookDays: 1, eatDays: 4 }, START), [START]);
  assert.deepEqual(cookDates({ cookDays: 3, eatDays: 9 }, START), [START, '2026-11-11', '2026-11-14']);
  assert.deepEqual(cookDates({ cookDays: 4, eatDays: 2 }, START), [START, '2026-11-09']);
  assert.deepEqual(cookDates({ cookDays: 2, cookWeekday2: 3, eatDays: 2 }, START), [START, '2026-11-09']);
  assert.equal(freshCookDays({ freezer: false }, 10, 1), 3);
  assert.equal(freshCookDays({ freezer: false }, 4, 1), 1);
  assert.equal(freshCookDays({ freezer: true }, 10, 1), 1);
});

// Every eating day has a cook day before it that is at most as old as the fridge allows.
const keepsFresh = (dates, start, days) =>
  Array.from({ length: days }, (_, index) => Date.parse(`${start}T00:00:00Z`) / 864e5 + index + 1).every(
    (day) =>
      dates.some((date) => {
        const age = day - Date.parse(`${date}T00:00:00Z`) / 864e5;
        return age >= 0 && age <= FRIDGE_DAYS;
      })
  );

test('without a freezer every cook weekday makes a plan that keeps, a second weekday only when it was chosen', () => {
  const today = '2026-11-16';
  for (let cookWeekday = 0; cookWeekday < 7; cookWeekday += 1)
    for (let cookWeekday2 = 0; cookWeekday2 < 7; cookWeekday2 += 1)
      for (const cookDays of [1, 2]) {
        const profile = { cookWeekday, cookWeekday2, cookDays, eatDays: 7, freezer: false };
        const shape = planShape({}, profile, today);
        const dates = cookDates(shape.profile, shape.start);
        assert.ok(keepsFresh(dates, shape.start, 7), `${cookWeekday}/${cookWeekday2}/${cookDays}: ${dates}`);
      }
  // Thursday with one cook day chosen: the second is spread, not the Wednesday the profile never asked for.
  const thursday = planShape({}, { cookWeekday: 4, cookWeekday2: 3, cookDays: 1, freezer: false }, today);
  assert.deepEqual(cookDates(thursday.profile, thursday.start), ['2026-11-19', '2026-11-23']);
  const sunday = planShape({}, { cookWeekday: 0, cookWeekday2: 3, cookDays: 1, freezer: false }, today);
  assert.deepEqual(cookDates(sunday.profile, sunday.start), ['2026-11-22', '2026-11-26']);
  // Two chosen, and the chosen weekday keeps: it stays.
  const chosen = planShape({}, { cookWeekday: 0, cookWeekday2: 3, cookDays: 2, freezer: false }, today);
  assert.deepEqual(cookDates(chosen.profile, chosen.start), ['2026-11-22', '2026-11-25']);
});

test('"Neu planen" keeps the chosen second weekday unless days or cook days were changed there', () => {
  const today = '2026-11-16';
  const profile = { cookDays: 2, cookWeekday: 6, cookWeekday2: 1, eatDays: 7 };
  const dates = (options) => {
    const shape = planShape(options, profile, today);
    return cookDates(shape.profile, shape.start);
  };
  assert.deepEqual(dates({}), ['2026-11-21', '2026-11-23']);
  assert.deepEqual(dates({ days: 7, cookDays: 2 }), ['2026-11-21', '2026-11-23']);
  // A start on another weekday spreads: the second weekday only fits a start on the first.
  assert.deepEqual(dates({ days: 7, cookDays: 2, start: 'tomorrow' }), ['2026-11-17', '2026-11-21']);
  assert.deepEqual(dates({ days: 7, cookDays: 2, start: 'today' }), ['2026-11-16', '2026-11-20']);
  assert.deepEqual(dates({ days: 7, cookDays: 2, start: '2026-11-28' }), ['2026-11-28', '2026-11-30']);
  for (const today of ['2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20', '2026-11-22']) {
    const shape = planShape({ start: 'today' }, { ...profile, freezer: true }, today);
    const [first, second] = cookDates(shape.profile, shape.start);
    assert.equal((Date.parse(second) - Date.parse(first)) / 864e5, 4, today);
  }
  assert.deepEqual(dates({ days: 6, cookDays: 2 }), ['2026-11-21', '2026-11-24']);
  assert.deepEqual(dates({ days: 7, cookDays: 3 }), ['2026-11-21', '2026-11-23', '2026-11-26']);
});

test('while a plan runs its own cook and shop days remind, not the weekdays', () => {
  const at = new Date('2026-11-03T08:00:00').getTime();
  const plan = {
    start: '2026-11-04',
    shopOn: '2026-11-03',
    cookDays: [{ date: '2026-11-04' }, { date: '2026-11-06' }],
    meals: [{ date: '2026-11-05' }, { date: '2026-11-08' }],
  };
  const alarms = blockAlarms({ cookWeekday: 0, shopWeekday: 6, cookTime: '10:00' }, at, plan);
  const ids = alarms.map((alarm) => alarm.id);
  assert.ok(
    ids.includes('cook-2026-11-04') && ids.includes('cook-2026-11-06') && ids.includes('shop-2026-11-03')
  );
  assert.ok(!ids.includes('cook-2026-11-08') && !ids.includes('shop-2026-11-07'));
  assert.ok(ids.includes('cook-2026-11-15'));
});

test('a second cook day keeps its own time once the first is done', () => {
  const at = new Date('2026-11-05T08:00:00').getTime();
  const plan = {
    start: '2026-11-04',
    shopOn: '2026-11-03',
    cookDays: [{ date: '2026-11-04', done: true }, { date: '2026-11-07' }],
    meals: [{ date: '2026-11-05' }, { date: '2026-11-10' }],
  };
  const alarms = blockAlarms({ cookWeekday: 3, cookTime: '10:00', cookTime2: '18:00' }, at, plan);
  const second = alarms.find((alarm) => alarm.id === 'cook-2026-11-07');
  assert.equal(second.at, new Date('2026-11-07T18:00:00').getTime());
  assert.equal(
    alarms.some((alarm) => alarm.id === 'cook-2026-11-04'),
    false
  );
});

test('fixed times become reminders for the coming weeks, at the chosen time', () => {
  const at = new Date('2026-11-03T12:00:00').getTime();
  const alarms = blockAlarms(
    {
      cookDays: 2,
      cookWeekday: 0,
      cookTime: '09:30',
      cookWeekday2: 3,
      cookTime2: '18:00',
      shopWeekday: 6,
      shopTime: '17:00',
    },
    at
  );
  assert.ok(alarms.every((alarm) => alarm.at > at));
  const first = alarms.find((alarm) => alarm.id === 'cook-2026-11-08');
  assert.equal(first.at, new Date('2026-11-08T09:30:00').getTime());
  assert.ok(alarms.some((alarm) => alarm.id === 'cook-2026-11-04'));
  assert.ok(alarms.some((alarm) => alarm.id === 'shop-2026-11-07'));
  assert.equal(new Set(alarms.map((alarm) => alarm.id)).size, alarms.length);
  assert.ok(alarms.length <= 24);
  const one = blockAlarms({ cookDays: 1, cookWeekday: 0, cookWeekday2: 3, shopWeekday: 6 }, at);
  assert.equal(
    one.some((alarm) => alarm.id === 'cook-2026-11-04'),
    false
  );
});

test('the calendar file blocks each time every week', () => {
  const text = calendarText(
    {
      cookDays: 2,
      cookWeekday: 0,
      cookTime: '09:30',
      cookWeekday2: 3,
      cookTime2: '18:00',
      shopWeekday: 6,
      shopTime: '17:00',
      cookMinutes: 90,
    },
    new Date('2026-11-03T12:00:00')
  );
  assert.equal(text.match(/BEGIN:VEVENT/g).length, 3);
  assert.ok(text.includes('DTSTART:20261108T093000'));
  assert.ok(text.includes('RRULE:FREQ=WEEKLY;BYDAY=SU'));
  assert.ok(text.includes('DTSTART:20261104T180000'));
  assert.ok(text.includes('DTSTART:20261107T170000'));
  assert.ok(text.includes('DURATION:PT90M'));
  assert.ok(text.includes('\r\n'));
  assert.equal(calendarText({ cookDays: 1 }).match(/BEGIN:VEVENT/g).length, 2);
});

test('after a fallback mid-answer only the earlier text goes back, with all that follows', () => {
  const content = [
    { type: 'thinking', thinking: 'a', signature: 's' },
    { type: 'text', text: 'Moment' },
    { type: 'tool_use', id: 'x', name: 'get_overview', input: {} },
    { type: 'fallback', from: { model: 'a' }, to: { model: 'b' } },
    { type: 'text', text: ', gleich.' },
    { type: 'tool_use', id: 'y', name: 'get_overview', input: {} },
  ];
  assert.deepEqual(
    kept(content).map((block) => block.id ?? block.text),
    ['Moment', ', gleich.', 'y']
  );
  assert.equal(kept(content.slice(0, 3)).length, 3);
});

test('a known food is counted by the app, anything else keeps the estimate within limits', () => {
  assert.deepEqual(
    entryFrom({ name: 'Skyr', food: 'skyr', grams: 200, kcal: 5, protein: 0, fat: 0, carbs: 0 }, 'a'),
    {
      id: 'a',
      name: 'Skyr',
      kcal: 130,
      protein: 22,
      fat: 0,
      carbs: 8,
    }
  );
  const guessed = entryFrom({
    name: '',
    food: 'quatsch',
    grams: -3,
    kcal: 99999,
    protein: -5,
    fat: '12',
    carbs: null,
  });
  assert.deepEqual(guessed, {
    id: undefined,
    name: 'Essen',
    kcal: 4000,
    protein: 0,
    fat: 12,
    carbs: 0,
    estimated: true,
  });
});

test('a day counts boxes by the day they were eaten and entries with their amount', () => {
  const plan = {
    id: 'p',
    recipes: [{ id: 'r', name: 'Chili', nutrition: { kcal: 600, protein: 40, fat: 20, carbs: 50 } }],
    meals: [
      { id: '1', date: '2026-11-05', meal: 'Mittagessen', recipeId: 'r', eaten: '2026-11-06' },
      { id: '2', date: '2026-11-06', meal: 'Abendessen', recipeId: 'r' },
    ],
  };
  const extras = {
    '2026-11-06': [{ name: 'Riegel', kcal: 200, protein: 20, fat: 8, carbs: 20, factor: 1.5 }],
  };
  const day = dayIntake('2026-11-06', [plan, plan], extras, '2026-11-06');
  assert.deepEqual(day.total, { kcal: 900, protein: 70, fat: 32, carbs: 80 });
  assert.equal(day.entries[0].name, 'Mittagessen: Chili');
  assert.equal(day.entries[1].id, 'x-0');
});

test('the week leaves out today and empty days; often eaten comes first and not twice a day', () => {
  const extras = {
    '2026-11-03': [{ name: 'Riegel', kcal: 1000, protein: 50 }],
    '2026-11-04': [
      { name: 'Riegel', kcal: 2000, protein: 100 },
      { name: 'Apfel', kcal: 50, protein: 0 },
    ],
    '2026-11-06': [{ name: 'Apfel', kcal: 3000, protein: 0 }],
  };
  const week = weekIntake('2026-11-06', [], extras);
  assert.equal(week.days.length, 7);
  assert.equal(week.counted, 2);
  assert.equal(week.average.kcal, 1525);
  assert.deepEqual(
    recentFoods(extras, '2026-11-06').map((entry) => entry.name),
    ['Riegel']
  );
});

test('a barcode passes only with the right check digit', () => {
  assert.equal(validCode('3017620422003'), true);
  assert.equal(validCode('3017620422004'), false);
  assert.equal(validCode('96385074'), true);
  assert.equal(validCode('036000291452'), true);
  assert.equal(validCode('12345'), false);
  assert.equal(validCode('30176204220x3'), false);
});

test('Open Food Facts answers become a product, energy in kJ only is turned into kcal', () => {
  const answer = {
    status: 1,
    product: {
      product_name: 'Nutella',
      brands: 'Nutella, Ferrero',
      quantity: '400 g',
      serving_size: '15 g (1 portion)',
      nutriments: { 'energy-kj_100g': 2252, proteins_100g: 6.3, fat_100g: 30.9, carbohydrates_100g: 57.5 },
    },
  };
  assert.deepEqual(productFrom('3017620422003', answer), {
    code: '3017620422003',
    name: 'Nutella',
    brand: 'Ferrero',
    per100: { kcal: 538, protein: 6.3, fat: 30.9, carbs: 57.5 },
    serving: 15,
    pack: 400,
  });
  assert.equal(productFrom('1', { status: 0 }), null);
  assert.equal(
    productFrom('1', { status: 1, product: { product_name: 'Wasser', nutriments: {} } }).per100,
    null
  );
  assert.deepEqual(entryFromProduct(productFrom('3017620422003', answer), 15), {
    name: 'Nutella, 15 g',
    kcal: 81,
    protein: 1,
    fat: 5,
    carbs: 9,
    barcode: '3017620422003',
  });
});

test('an unknown barcode is no product, and only the number goes out', async () => {
  let asked = '';
  const fetcher = async (url) => {
    asked = url;
    return { status: 404, ok: false };
  };
  assert.equal(await lookupProduct('4006381333931', fetcher), null);
  assert.match(
    asked,
    /^https:\/\/world\.openfoodfacts\.org\/api\/v2\/product\/4006381333931\.json\?fields=[a-z_,0-9]+$/
  );
});

test('a box of a day that is over counts as eaten, unless it was marked as not eaten', () => {
  const plan = {
    id: 'p',
    recipes: [{ id: 'r', name: 'Chili', nutrition: { kcal: 600, protein: 40, fat: 20, carbs: 50 } }],
    meals: [
      { id: '1', date: '2026-11-05', meal: 'Mittagessen', recipeId: 'r' },
      { id: '2', date: '2026-11-05', meal: 'Abendessen', recipeId: 'r', missed: true },
      { id: '3', date: '2026-11-06', meal: 'Mittagessen', recipeId: 'r' },
    ],
  };
  const past = dayIntake('2026-11-05', [plan], {}, '2026-11-06');
  assert.equal(past.total.kcal, 600);
  assert.equal(past.entries[0].assumed, true);
  assert.equal(dayIntake('2026-11-06', [plan], {}, '2026-11-06').total.kcal, 0);
});

test('cook day: "Weiter" goes to the next open step, then back to one left open, then to the boxes', () => {
  const day = { steps: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] };
  assert.equal(nextOpen(day, ['a'], 'a'), 'b');
  assert.equal(nextOpen(day, ['b', 'c'], 'c'), 'a');
  assert.equal(nextOpen(day, ['a', 'b', 'c'], 'b'), null);
});

test('cook day: an old session keeps its place, small amounts read in spoons, timers by what ends first', () => {
  const day = { steps: [{ id: 's1' }, { id: 's2' }, { id: 's3' }] };
  const ready = readySession({ date: 'd', step: 2, timers: [{ id: 't', name: 'Reis', endAt: 5 }] }, day);
  assert.equal(ready.at, 's3');
  assert.deepEqual(ready.done, ['s1', 's2']);
  assert.equal(ready.phase, 'steps');
  assert.equal(readySession({ date: 'd', step: 3, timers: [] }, day).phase, 'labels');
  assert.equal(handyAmount('Olivenöl', 30), '30 g (ca. 3 EL)');
  assert.equal(handyAmount('Salz', 6), '6 g (ca. 1,5 TL)');
  assert.equal(handyAmount('Rinderhack', 420), '420 g');
  assert.deepEqual(
    sortedTimers([{ endAt: 9 }, { endAt: 3 }]).map((timer) => timer.endAt),
    [3, 9]
  );
});

test('cook day: rewritten steps get fresh ids, an empty answer changes nothing', () => {
  const day = { date: 'd', minutes: 60, steps: [{ id: 's1', title: 'x' }] };
  assert.equal(finishCookDay({ steps: [{ title: ' ' }] }, day), null);
  const better = finishCookDay(
    { minutes: 75, equipment: ['Topf'], steps: [{ title: 'Eins' }, { title: 'Zwei' }] },
    day
  );
  assert.equal(better.minutes, 75);
  assert.deepEqual(better.equipment, ['Topf']);
  assert.equal(new Set(better.steps.map((step) => step.id)).size, 2);
  assert.ok(better.steps.every((step) => step.id !== 's1'));
});

test('"busy" from the server is not the same as being locked out', async () => {
  const { call } = await import('../src/session.js');
  const real = globalThis.fetch;
  const answer = (status, body) => {
    globalThis.fetch = async () => new Response(JSON.stringify(body), { status });
  };
  const codeOf = (path) =>
    call(path, { method: 'POST', body: '{}' }, null).then(
      () => 'ok',
      (err) => err.code
    );
  try {
    answer(429, { error: 'busy' });
    assert.equal(await codeOf('/v1/ai/messages'), 'busy');
    answer(429, { error: 'too many attempts' });
    assert.equal(await codeOf('/v1/login'), 'blocked');
    answer(402, { error: 'budget', used: 4.5, budget: 5 });
    assert.equal(await codeOf('/v1/ai/messages'), 'budget');
  } finally {
    globalThis.fetch = real;
  }
});

test('signing out turns reminders off, so the next sign-in does not think they are on', async () => {
  const { pushOff, pushOn } = await import('../src/push.js');
  const { read, write } = await import('../src/store.js');
  await withApp([{}], async () => {
    write('push', { at: '2026-12-06T10:00:00.000Z' });
    assert.ok(read('push', null));
    await pushOff();
    assert.equal(read('push', null), null);
    assert.equal(pushOn(), false);
  });
});
