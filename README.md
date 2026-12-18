# Spill the Beans

A Nutrition Facts label generator for Food & Exercise Science at Little Chute High School.

Students paste an ingredient list, and the app:

- matches every line to a food in the USDA FoodData Central database (13,224 foods: SR Legacy plus FNDDS),
- turns amounts like "2 1/4 cups" or "1 (15 oz) can" into grams using USDA cup, spoon and size weights,
- adds up the nutrients, splits them into servings, and applies the FDA rounding rules and 2020 Daily Values,
- draws a real Nutrition Facts label that downloads as a PNG (or copies straight into Google Docs or Slides).

Learning extras: the Label Detective (tap any label line to see the exact amount, the FDA rounding rule, the %DV math and which ingredients it came from), 5/20 Rule highlighting, and 12 claim badges (Low Sodium, Good Source of Fiber, and so on) that unlock when a recipe meets FDA claim rules. The recipe card PNG shows the student's name, ingredient matches, serving math, 5/20 check, label and claims earned.

The hamburger menu holds the accessibility settings: bigger and biggest text, high contrast, dyslexia-friendly font, color-blind friendly colors, read aloud buttons, reading guide, and calm mode.

## Files

- `index.html` is the interface (HTML, CSS and JavaScript in one file).
- `core.js` is the engine: ingredient parsing, food matching, gram conversion, FDA rounding and claims.
- `data/foods.js` is the USDA food database (public domain), loaded as a script so the app also opens straight from the folder.
- `fonts/` holds Libre Franklin, the typeface for the whole app and the label.
- `img/` holds the icon and the LC logo.

No build step. Host the folder on any static host such as Vercel.

Mr. Nicholas Rankin, Little Chute High School
