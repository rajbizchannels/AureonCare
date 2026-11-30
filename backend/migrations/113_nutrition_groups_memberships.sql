-- Migration 113: meal plans and a food database, group-session capacity, recurring patient memberships.
--
-- Creates the tables in every practice schema and the template and registers them for new
-- practices; adds the shared food catalogue public.food_items (116 common foods, values per 100 g,
-- rounded reference values compiled from public food-composition tables (USDA FoodData Central / UK CoFID) —
-- for planning, not for medical dosing; practices add their own foods and products).
--
-- Safe to paste into the Supabase SQL editor as postgres, and to re-run. The tenant runner's
-- equivalent is tenant/023_nutrition_groups_memberships.sql.

SET search_path TO public;

CREATE TABLE IF NOT EXISTS public.food_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code varchar(40) NOT NULL UNIQUE,
  name varchar(160) NOT NULL,
  category varchar(60) NOT NULL,
  kcal numeric(7,1), protein_g numeric(6,2), carbs_g numeric(6,2), sugar_g numeric(6,2), fibre_g numeric(6,2), fat_g numeric(6,2), sat_fat_g numeric(6,2), sodium_mg numeric(8,1),
  default_serving_g numeric(7,1),
  serving_label varchar(60),
  allergens text[] NOT NULL DEFAULT '{}',
  is_active boolean NOT NULL DEFAULT true
);
CREATE INDEX IF NOT EXISTS idx_food_items_name ON public.food_items (lower(name));
INSERT INTO public.food_items (code, name, category, kcal, protein_g, carbs_g, sugar_g, fibre_g, fat_g, sat_fat_g, sodium_mg, default_serving_g, serving_label, allergens) VALUES
  ('oats-rolled', 'Oats, rolled, dry', 'Grains & cereals', 379, 13.2, 67.7, 1.0, 10.1, 6.5, 1.1, 6, 40, '40 g', '{gluten}'),
  ('porridge-water', 'Porridge made with water', 'Grains & cereals', 71, 2.5, 12.0, 0.3, 1.7, 1.5, 0.3, 4, 250, '1 bowl', '{gluten}'),
  ('rice-white-cooked', 'Rice, white, cooked', 'Grains & cereals', 130, 2.7, 28.2, 0.1, 0.4, 0.3, 0.1, 1, 180, '1 cup', '{}'),
  ('rice-brown-cooked', 'Rice, brown, cooked', 'Grains & cereals', 123, 2.7, 25.6, 0.2, 1.6, 1.0, 0.3, 4, 180, '1 cup', '{}'),
  ('pasta-cooked', 'Pasta, wheat, cooked', 'Grains & cereals', 158, 5.8, 30.9, 0.6, 1.8, 0.9, 0.2, 1, 180, '1 cup', '{gluten}'),
  ('pasta-wholewheat-cooked', 'Pasta, wholewheat, cooked', 'Grains & cereals', 149, 6.0, 30.1, 0.8, 3.9, 1.7, 0.3, 4, 180, '1 cup', '{gluten}'),
  ('quinoa-cooked', 'Quinoa, cooked', 'Grains & cereals', 120, 4.4, 21.3, 0.9, 2.8, 1.9, 0.2, 7, 185, '1 cup', '{}'),
  ('couscous-cooked', 'Couscous, cooked', 'Grains & cereals', 112, 3.8, 23.2, 0.1, 1.4, 0.2, 0.0, 5, 160, '1 cup', '{gluten}'),
  ('bulgur-cooked', 'Bulgur wheat, cooked', 'Grains & cereals', 83, 3.1, 18.6, 0.1, 4.5, 0.2, 0.0, 5, 180, '1 cup', '{gluten}'),
  ('bread-white', 'Bread, white', 'Grains & cereals', 265, 9.0, 49.0, 5.0, 2.7, 3.2, 0.7, 490, 35, '1 slice', '{gluten}'),
  ('bread-wholemeal', 'Bread, wholemeal', 'Grains & cereals', 247, 13.0, 41.0, 6.0, 7.0, 3.4, 0.7, 450, 36, '1 slice', '{gluten}'),
  ('bread-rye', 'Bread, rye', 'Grains & cereals', 259, 8.5, 48.3, 3.9, 5.8, 3.3, 0.6, 603, 32, '1 slice', '{gluten}'),
  ('tortilla-wheat', 'Tortilla, wheat', 'Grains & cereals', 304, 8.2, 49.4, 2.6, 3.5, 7.8, 2.0, 690, 45, '1 wrap', '{gluten}'),
  ('cornflakes', 'Cornflakes', 'Grains & cereals', 357, 7.5, 84.1, 9.5, 3.3, 0.4, 0.1, 729, 30, '30 g', '{}'),
  ('muesli', 'Muesli, no added sugar', 'Grains & cereals', 363, 10.5, 66.2, 15.5, 7.6, 5.9, 1.0, 30, 45, '45 g', '{gluten,nuts}'),
  ('granola', 'Granola', 'Grains & cereals', 471, 10.0, 64.0, 24.0, 6.0, 20.0, 3.6, 26, 45, '45 g', '{gluten,nuts}'),
  ('crackers-cream', 'Crackers, cream', 'Grains & cereals', 440, 9.5, 68.3, 1.3, 2.7, 14.5, 6.0, 610, 8, '1 cracker', '{gluten}'),
  ('rice-cakes', 'Rice cakes, plain', 'Grains & cereals', 387, 8.2, 81.5, 0.9, 4.2, 2.8, 0.6, 29, 9, '1 cake', '{}'),
  ('potato-boiled', 'Potato, boiled, no skin', 'Vegetables', 86, 1.7, 20.0, 0.9, 1.8, 0.1, 0.0, 5, 175, '1 medium', '{}'),
  ('potato-baked-skin', 'Potato, baked, with skin', 'Vegetables', 93, 2.5, 21.2, 1.2, 2.2, 0.1, 0.0, 10, 200, '1 medium', '{}'),
  ('sweet-potato-baked', 'Sweet potato, baked', 'Vegetables', 90, 2.0, 20.7, 6.5, 3.3, 0.2, 0.1, 36, 150, '1 medium', '{}'),
  ('broccoli-boiled', 'Broccoli, boiled', 'Vegetables', 35, 2.4, 7.2, 1.4, 3.3, 0.4, 0.1, 41, 80, '1 portion', '{}'),
  ('carrot-raw', 'Carrot, raw', 'Vegetables', 41, 0.9, 9.6, 4.7, 2.8, 0.2, 0.0, 69, 80, '1 medium', '{}'),
  ('spinach-raw', 'Spinach, raw', 'Vegetables', 23, 2.9, 3.6, 0.4, 2.2, 0.4, 0.1, 79, 30, '1 cup', '{}'),
  ('tomato-raw', 'Tomato, raw', 'Vegetables', 18, 0.9, 3.9, 2.6, 1.2, 0.2, 0.0, 5, 120, '1 medium', '{}'),
  ('cucumber-raw', 'Cucumber, raw', 'Vegetables', 15, 0.7, 3.6, 1.7, 0.5, 0.1, 0.0, 2, 100, '1/3 cucumber', '{}'),
  ('lettuce-raw', 'Lettuce, mixed leaves', 'Vegetables', 15, 1.4, 2.9, 0.8, 1.3, 0.2, 0.0, 28, 30, '1 bowl', '{}'),
  ('pepper-red-raw', 'Pepper (bell), red, raw', 'Vegetables', 31, 1.0, 6.0, 4.2, 2.1, 0.3, 0.0, 4, 120, '1 pepper', '{}'),
  ('onion-raw', 'Onion, raw', 'Vegetables', 40, 1.1, 9.3, 4.2, 1.7, 0.1, 0.0, 4, 80, '1 medium', '{}'),
  ('courgette-raw', 'Courgette (zucchini), raw', 'Vegetables', 17, 1.2, 3.1, 2.5, 1.0, 0.3, 0.1, 8, 120, '1 medium', '{}'),
  ('cauliflower-boiled', 'Cauliflower, boiled', 'Vegetables', 23, 1.8, 4.1, 2.1, 2.3, 0.5, 0.1, 15, 80, '1 portion', '{}'),
  ('green-beans-boiled', 'Green beans, boiled', 'Vegetables', 35, 1.9, 7.9, 1.6, 3.2, 0.3, 0.1, 1, 80, '1 portion', '{}'),
  ('peas-boiled', 'Peas, green, boiled', 'Vegetables', 84, 5.4, 15.6, 5.9, 5.5, 0.2, 0.0, 3, 80, '1 portion', '{}'),
  ('sweetcorn-boiled', 'Sweetcorn, boiled', 'Vegetables', 96, 3.4, 21.0, 4.5, 2.4, 1.5, 0.2, 1, 80, '1 portion', '{}'),
  ('mushrooms-raw', 'Mushrooms, raw', 'Vegetables', 22, 3.1, 3.3, 2.0, 1.0, 0.3, 0.1, 5, 70, '1 portion', '{}'),
  ('kale-raw', 'Kale, raw', 'Vegetables', 35, 2.9, 4.4, 1.0, 4.1, 1.5, 0.2, 53, 30, '1 cup', '{}'),
  ('avocado', 'Avocado', 'Vegetables', 160, 2.0, 8.5, 0.7, 6.7, 14.7, 2.1, 7, 75, '1/2 avocado', '{}'),
  ('beetroot-boiled', 'Beetroot, boiled', 'Vegetables', 44, 1.7, 10.0, 8.0, 2.0, 0.2, 0.0, 77, 80, '1 portion', '{}'),
  ('apple', 'Apple, raw', 'Fruit', 52, 0.3, 13.8, 10.4, 2.4, 0.2, 0.0, 1, 180, '1 medium', '{}'),
  ('banana', 'Banana, raw', 'Fruit', 89, 1.1, 22.8, 12.2, 2.6, 0.3, 0.1, 1, 120, '1 medium', '{}'),
  ('orange', 'Orange, raw', 'Fruit', 47, 0.9, 11.8, 9.4, 2.4, 0.1, 0.0, 0, 150, '1 medium', '{}'),
  ('pear', 'Pear, raw', 'Fruit', 57, 0.4, 15.2, 9.8, 3.1, 0.1, 0.0, 1, 170, '1 medium', '{}'),
  ('strawberries', 'Strawberries, raw', 'Fruit', 32, 0.7, 7.7, 4.9, 2.0, 0.3, 0.0, 1, 150, '1 cup', '{}'),
  ('blueberries', 'Blueberries, raw', 'Fruit', 57, 0.7, 14.5, 10.0, 2.4, 0.3, 0.0, 1, 80, '1 handful', '{}'),
  ('raspberries', 'Raspberries, raw', 'Fruit', 52, 1.2, 11.9, 4.4, 6.5, 0.7, 0.0, 1, 80, '1 handful', '{}'),
  ('grapes', 'Grapes, raw', 'Fruit', 69, 0.7, 18.1, 15.5, 0.9, 0.2, 0.1, 2, 80, '1 handful', '{}'),
  ('mango', 'Mango, raw', 'Fruit', 60, 0.8, 15.0, 13.7, 1.6, 0.4, 0.1, 1, 165, '1 cup', '{}'),
  ('pineapple', 'Pineapple, raw', 'Fruit', 50, 0.5, 13.1, 9.9, 1.4, 0.1, 0.0, 1, 165, '1 cup', '{}'),
  ('kiwi', 'Kiwi fruit, raw', 'Fruit', 61, 1.1, 14.7, 9.0, 3.0, 0.5, 0.0, 3, 75, '1 fruit', '{}'),
  ('melon', 'Melon (cantaloupe), raw', 'Fruit', 34, 0.8, 8.2, 7.9, 0.9, 0.2, 0.1, 16, 160, '1 slice', '{}'),
  ('dates-dried', 'Dates, dried', 'Fruit', 282, 2.5, 75.0, 63.4, 8.0, 0.4, 0.0, 2, 24, '3 dates', '{}'),
  ('raisins', 'Raisins', 'Fruit', 299, 3.1, 79.2, 59.2, 3.7, 0.5, 0.1, 11, 30, '1 small box', '{}'),
  ('milk-whole', 'Milk, whole (3.5%)', 'Dairy & eggs', 61, 3.2, 4.8, 5.1, 0.0, 3.3, 1.9, 43, 200, '1 glass', '{milk}'),
  ('milk-semi', 'Milk, semi-skimmed (1.7%)', 'Dairy & eggs', 46, 3.4, 4.8, 4.8, 0.0, 1.7, 1.1, 44, 200, '1 glass', '{milk}'),
  ('milk-skimmed', 'Milk, skimmed', 'Dairy & eggs', 34, 3.4, 5.0, 5.0, 0.0, 0.1, 0.1, 42, 200, '1 glass', '{milk}'),
  ('yogurt-greek', 'Yogurt, Greek, plain (full fat)', 'Dairy & eggs', 97, 9.0, 3.9, 3.9, 0.0, 5.0, 3.3, 35, 150, '1 pot', '{milk}'),
  ('yogurt-greek-0', 'Yogurt, Greek, plain, fat-free', 'Dairy & eggs', 59, 10.2, 3.6, 3.2, 0.0, 0.4, 0.1, 36, 150, '1 pot', '{milk}'),
  ('yogurt-natural', 'Yogurt, natural, low fat', 'Dairy & eggs', 63, 5.3, 7.0, 7.0, 0.0, 1.6, 1.0, 70, 150, '1 pot', '{milk}'),
  ('cheese-cheddar', 'Cheese, cheddar', 'Dairy & eggs', 403, 24.9, 1.3, 0.5, 0.0, 33.1, 21.1, 621, 30, '1 slice', '{milk}'),
  ('cheese-mozzarella', 'Cheese, mozzarella', 'Dairy & eggs', 280, 27.5, 3.1, 1.2, 0.0, 17.1, 10.9, 627, 30, '30 g', '{milk}'),
  ('cheese-feta', 'Cheese, feta', 'Dairy & eggs', 264, 14.2, 4.1, 4.1, 0.0, 21.3, 14.9, 1116, 30, '30 g', '{milk}'),
  ('cottage-cheese', 'Cottage cheese, low fat', 'Dairy & eggs', 72, 12.4, 2.7, 2.7, 0.0, 1.0, 0.6, 406, 100, '1/2 cup', '{milk}'),
  ('egg-boiled', 'Egg, boiled', 'Dairy & eggs', 155, 12.6, 1.1, 1.1, 0.0, 10.6, 3.3, 124, 50, '1 egg', '{egg}'),
  ('egg-scrambled', 'Egg, scrambled (with milk)', 'Dairy & eggs', 149, 10.0, 1.6, 1.4, 0.0, 11.0, 3.3, 145, 100, '2 eggs', '{egg,milk}'),
  ('butter', 'Butter', 'Dairy & eggs', 717, 0.9, 0.1, 0.1, 0.0, 81.1, 51.4, 643, 10, '1 pat', '{milk}'),
  ('chicken-breast-grilled', 'Chicken breast, grilled, no skin', 'Meat, fish & protein', 165, 31.0, 0.0, 0.0, 0.0, 3.6, 1.0, 74, 120, '1 breast', '{}'),
  ('chicken-thigh-roast', 'Chicken thigh, roasted, no skin', 'Meat, fish & protein', 209, 26.0, 0.0, 0.0, 0.0, 10.9, 3.0, 95, 100, '1 thigh', '{}'),
  ('turkey-breast', 'Turkey breast, roasted', 'Meat, fish & protein', 135, 30.1, 0.0, 0.0, 0.0, 0.7, 0.2, 99, 100, '100 g', '{}'),
  ('beef-mince-lean', 'Beef mince, lean, cooked', 'Meat, fish & protein', 218, 26.1, 0.0, 0.0, 0.0, 11.8, 4.6, 72, 100, '100 g', '{}'),
  ('beef-steak', 'Beef steak (sirloin), grilled', 'Meat, fish & protein', 206, 29.5, 0.0, 0.0, 0.0, 9.0, 3.5, 60, 150, '1 steak', '{}'),
  ('pork-loin', 'Pork loin, roasted', 'Meat, fish & protein', 242, 27.3, 0.0, 0.0, 0.0, 13.9, 5.1, 62, 100, '100 g', '{}'),
  ('lamb-leg', 'Lamb leg, roasted', 'Meat, fish & protein', 258, 25.6, 0.0, 0.0, 0.0, 16.5, 7.0, 65, 100, '100 g', '{}'),
  ('ham', 'Ham, sliced', 'Meat, fish & protein', 145, 20.9, 1.5, 1.0, 0.0, 5.5, 1.8, 1203, 30, '2 slices', '{}'),
  ('salmon-baked', 'Salmon, baked', 'Meat, fish & protein', 206, 22.1, 0.0, 0.0, 0.0, 12.4, 2.5, 61, 120, '1 fillet', '{fish}'),
  ('cod-baked', 'Cod, baked', 'Meat, fish & protein', 105, 22.8, 0.0, 0.0, 0.0, 0.9, 0.2, 78, 120, '1 fillet', '{fish}'),
  ('tuna-canned-water', 'Tuna, canned in water, drained', 'Meat, fish & protein', 116, 25.5, 0.0, 0.0, 0.0, 0.8, 0.2, 247, 100, '1 can', '{fish}'),
  ('mackerel-smoked', 'Mackerel, smoked', 'Meat, fish & protein', 305, 18.9, 0.0, 0.0, 0.0, 25.1, 5.2, 750, 80, '1 fillet', '{fish}'),
  ('sardines-canned', 'Sardines, canned in oil, drained', 'Meat, fish & protein', 208, 24.6, 0.0, 0.0, 0.0, 11.5, 1.5, 307, 90, '1 can', '{fish}'),
  ('prawns-cooked', 'Prawns, cooked', 'Meat, fish & protein', 99, 24.0, 0.2, 0.0, 0.0, 0.3, 0.1, 111, 80, '1 portion', '{crustaceans}'),
  ('tofu-firm', 'Tofu, firm', 'Meat, fish & protein', 144, 15.6, 2.8, 0.6, 2.3, 8.7, 1.3, 14, 100, '100 g', '{soya}'),
  ('tempeh', 'Tempeh', 'Meat, fish & protein', 192, 20.3, 7.6, 0.0, 0.0, 10.8, 2.2, 9, 100, '100 g', '{soya}'),
  ('lentils-boiled', 'Lentils, boiled', 'Legumes', 116, 9.0, 20.1, 1.8, 7.9, 0.4, 0.1, 2, 150, '1/2 cup', '{}'),
  ('chickpeas-boiled', 'Chickpeas, boiled', 'Legumes', 164, 8.9, 27.4, 4.8, 7.6, 2.6, 0.3, 7, 150, '1/2 cup', '{}'),
  ('kidney-beans-boiled', 'Kidney beans, boiled', 'Legumes', 127, 8.7, 22.8, 0.3, 6.4, 0.5, 0.1, 1, 150, '1/2 cup', '{}'),
  ('black-beans-boiled', 'Black beans, boiled', 'Legumes', 132, 8.9, 23.7, 0.3, 8.7, 0.5, 0.1, 1, 150, '1/2 cup', '{}'),
  ('baked-beans', 'Baked beans in tomato sauce', 'Legumes', 94, 4.8, 13.6, 4.9, 4.1, 0.4, 0.1, 400, 200, '1/2 can', '{}'),
  ('hummus', 'Hummus', 'Legumes', 166, 7.9, 14.3, 0.3, 6.0, 9.6, 1.4, 379, 30, '2 tbsp', '{sesame}'),
  ('edamame', 'Edamame, cooked', 'Legumes', 121, 11.9, 8.9, 2.2, 5.2, 5.2, 0.6, 6, 100, '1/2 cup', '{soya}'),
  ('almonds', 'Almonds', 'Nuts, seeds & fats', 579, 21.2, 21.6, 4.4, 12.5, 49.9, 3.8, 1, 30, '1 handful', '{nuts}'),
  ('walnuts', 'Walnuts', 'Nuts, seeds & fats', 654, 15.2, 13.7, 2.6, 6.7, 65.2, 6.1, 2, 30, '1 handful', '{nuts}'),
  ('peanuts', 'Peanuts, roasted', 'Nuts, seeds & fats', 585, 23.7, 21.5, 4.2, 8.0, 49.7, 6.9, 6, 30, '1 handful', '{peanuts}'),
  ('peanut-butter', 'Peanut butter, smooth', 'Nuts, seeds & fats', 588, 25.1, 20.0, 9.2, 6.0, 50.0, 10.1, 459, 16, '1 tbsp', '{peanuts}'),
  ('cashews', 'Cashews', 'Nuts, seeds & fats', 553, 18.2, 30.2, 5.9, 3.3, 43.9, 7.8, 12, 30, '1 handful', '{nuts}'),
  ('chia-seeds', 'Chia seeds', 'Nuts, seeds & fats', 486, 16.5, 42.1, 0.0, 34.4, 30.7, 3.3, 16, 15, '1 tbsp', '{}'),
  ('flaxseed', 'Flaxseed, ground', 'Nuts, seeds & fats', 534, 18.3, 28.9, 1.6, 27.3, 42.2, 3.7, 30, 10, '1 tbsp', '{}'),
  ('pumpkin-seeds', 'Pumpkin seeds', 'Nuts, seeds & fats', 559, 30.2, 10.7, 1.4, 6.0, 49.1, 8.7, 7, 30, '1 handful', '{}'),
  ('sunflower-seeds', 'Sunflower seeds', 'Nuts, seeds & fats', 584, 20.8, 20.0, 2.6, 8.6, 51.5, 4.5, 9, 30, '1 handful', '{}'),
  ('olive-oil', 'Olive oil', 'Nuts, seeds & fats', 884, 0.0, 0.0, 0.0, 0.0, 100.0, 13.8, 2, 10, '1 tbsp', '{}'),
  ('rapeseed-oil', 'Rapeseed (canola) oil', 'Nuts, seeds & fats', 884, 0.0, 0.0, 0.0, 0.0, 100.0, 7.4, 0, 10, '1 tbsp', '{}'),
  ('orange-juice', 'Orange juice', 'Drinks', 45, 0.7, 10.4, 8.4, 0.2, 0.2, 0.0, 1, 200, '1 glass', '{}'),
  ('soy-drink', 'Soya drink, unsweetened', 'Drinks', 33, 3.3, 0.6, 0.1, 0.5, 1.8, 0.3, 38, 200, '1 glass', '{soya}'),
  ('oat-drink', 'Oat drink', 'Drinks', 46, 1.0, 6.7, 3.3, 0.8, 1.5, 0.2, 40, 200, '1 glass', '{gluten}'),
  ('cola', 'Cola, regular', 'Drinks', 42, 0.0, 10.6, 10.6, 0.0, 0.0, 0.0, 4, 330, '1 can', '{}'),
  ('beer', 'Beer, lager (4%)', 'Drinks', 43, 0.5, 3.6, 0.0, 0.0, 0.0, 0.0, 4, 500, '1 pint', '{gluten}'),
  ('wine-red', 'Wine, red', 'Drinks', 85, 0.1, 2.6, 0.6, 0.0, 0.0, 0.0, 4, 175, '1 glass', '{sulphites}'),
  ('coffee-black', 'Coffee, black', 'Drinks', 2, 0.3, 0.0, 0.0, 0.0, 0.0, 0.0, 2, 240, '1 mug', '{}'),
  ('dark-chocolate', 'Dark chocolate (70-85%)', 'Snacks & sweets', 598, 7.8, 45.9, 24.0, 10.9, 42.6, 24.5, 20, 20, '2 squares', '{milk}'),
  ('milk-chocolate', 'Milk chocolate', 'Snacks & sweets', 535, 7.7, 59.4, 51.5, 3.4, 29.7, 18.5, 79, 25, '1 small bar', '{milk}'),
  ('crisps', 'Crisps (potato chips)', 'Snacks & sweets', 536, 7.0, 53.0, 0.3, 4.4, 34.6, 3.1, 525, 30, '1 bag', '{}'),
  ('biscuit-digestive', 'Digestive biscuit', 'Snacks & sweets', 471, 7.2, 62.0, 16.6, 3.6, 21.0, 9.8, 490, 15, '1 biscuit', '{gluten,milk}'),
  ('honey', 'Honey', 'Snacks & sweets', 304, 0.3, 82.4, 82.1, 0.2, 0.0, 0.0, 4, 21, '1 tbsp', '{}'),
  ('jam', 'Jam', 'Snacks & sweets', 278, 0.4, 68.9, 48.5, 1.1, 0.1, 0.0, 32, 15, '1 tbsp', '{}'),
  ('sugar', 'Sugar, white', 'Snacks & sweets', 387, 0.0, 100.0, 100.0, 0.0, 0.0, 0.0, 1, 4, '1 tsp', '{}'),
  ('protein-powder-whey', 'Whey protein powder', 'Snacks & sweets', 375, 75.0, 10.0, 6.0, 0.0, 5.0, 2.5, 300, 30, '1 scoop', '{milk}'),
  ('pizza-margherita', 'Pizza, margherita', 'Ready meals', 266, 11.0, 33.0, 3.6, 2.3, 10.0, 4.5, 598, 150, '1/3 pizza', '{gluten,milk}'),
  ('soup-vegetable', 'Vegetable soup', 'Ready meals', 38, 1.2, 6.5, 2.4, 1.3, 0.9, 0.2, 280, 300, '1 bowl', '{}')
ON CONFLICT (code) DO NOTHING;
DO $g$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'aureoncare_app') THEN GRANT SELECT ON public.food_items TO aureoncare_app; END IF;
END $g$;

INSERT INTO control.tenant_tables (table_name, sort_order) VALUES
  ('practice_foods', 610),
  ('meal_plans', 611),
  ('meal_plan_items', 612),
  ('group_sessions', 613),
  ('group_session_attendees', 614),
  ('membership_plans', 615),
  ('patient_memberships', 616),
  ('membership_usage', 617)
ON CONFLICT (table_name) DO NOTHING;

DO $fan$
DECLARE s text; done int := 0; skipped int := 0;
BEGIN
  FOR s IN SELECT 'template'::text UNION ALL SELECT schema_name FROM control.tenants ORDER BY 1 LOOP
    IF to_regclass(format('%I.patients', s)) IS NULL OR to_regclass(format('%I.appointment_types', s)) IS NULL
       OR to_regclass(format('%I.billing_invoices', s)) IS NULL OR to_regclass(format('%I.billing_payments', s)) IS NULL THEN skipped := skipped + 1; CONTINUE; END IF;
    EXECUTE format('SET search_path TO %I, public', s);
    EXECUTE $ddl$
-- 1. Meal plans. Foods come from the shared catalogue (public.food_items) or the practice's own
--    list (practice_foods); a plan line keeps a snapshot of the nutrients for its quantity, so a
--    plan does not change when a food is edited later.
CREATE TABLE IF NOT EXISTS practice_foods (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name varchar(160) NOT NULL,
  brand varchar(120),
  category varchar(60),
  kcal numeric(7,1), protein_g numeric(6,2), carbs_g numeric(6,2), sugar_g numeric(6,2), fibre_g numeric(6,2), fat_g numeric(6,2), sat_fat_g numeric(6,2), sodium_mg numeric(8,1),
  default_serving_g numeric(7,1),
  serving_label varchar(60),
  allergens text[] NOT NULL DEFAULT '{}',
  notes text,
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_practice_foods_name ON practice_foods (lower(name)) WHERE is_active;
CREATE TABLE IF NOT EXISTS meal_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  title varchar(160) NOT NULL,
  goal text,
  status varchar(10) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'archived')),
  start_date date,
  end_date date,
  days smallint NOT NULL DEFAULT 7 CHECK (days BETWEEN 1 AND 14),
  target_kcal numeric(7,1),
  target_protein_g numeric(6,1),
  target_carbs_g numeric(6,1),
  target_fat_g numeric(6,1),
  shared_with_patient boolean NOT NULL DEFAULT false,
  notes text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_meal_plans_patient ON meal_plans (patient_id, status);
CREATE TABLE IF NOT EXISTS meal_plan_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id uuid NOT NULL REFERENCES meal_plans(id) ON DELETE CASCADE,
  day_number smallint NOT NULL DEFAULT 0 CHECK (day_number BETWEEN 0 AND 14),
  meal varchar(20) NOT NULL CHECK (meal IN ('breakfast', 'morning_snack', 'lunch', 'afternoon_snack', 'dinner', 'evening_snack')),
  food_source varchar(10) NOT NULL CHECK (food_source IN ('catalogue', 'practice', 'free')),
  food_id uuid,
  name varchar(160) NOT NULL,
  quantity_g numeric(8,1) NOT NULL CHECK (quantity_g > 0 AND quantity_g <= 5000),
  serving_note varchar(80),
  kcal numeric(7,1), protein_g numeric(6,2), carbs_g numeric(6,2), sugar_g numeric(6,2), fibre_g numeric(6,2), fat_g numeric(6,2), sat_fat_g numeric(6,2), sodium_mg numeric(8,1),
  notes text,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_meal_plan_items_plan ON meal_plan_items (plan_id, day_number, meal, sort_order);

-- 2. Group sessions: a session with a capacity and a roster; each booked attendee also has an
--    ordinary appointment (group_session_id), so reminders, the portal and invoices work as usual.
ALTER TABLE appointment_types ADD COLUMN IF NOT EXISTS max_participants integer CHECK (max_participants IS NULL OR max_participants BETWEEN 1 AND 500);
ALTER TABLE appointment_types ADD COLUMN IF NOT EXISTS allow_waitlist boolean NOT NULL DEFAULT true;
CREATE TABLE IF NOT EXISTS group_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title varchar(160) NOT NULL,
  appointment_type varchar(100),
  provider_id uuid,
  location_id uuid,
  offering_id uuid,
  start_time timestamp NOT NULL,
  end_time timestamp NOT NULL,
  capacity integer NOT NULL CHECK (capacity BETWEEN 1 AND 500),
  allow_waitlist boolean NOT NULL DEFAULT true,
  bookable_online boolean NOT NULL DEFAULT false,
  status varchar(10) NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'cancelled', 'completed')),
  notes text,
  series_id uuid,
  series_index integer,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz,
  cancellation_reason text,
  CHECK (end_time > start_time)
);
CREATE INDEX IF NOT EXISTS idx_group_sessions_time ON group_sessions (start_time) WHERE status = 'scheduled';
CREATE INDEX IF NOT EXISTS idx_group_sessions_provider ON group_sessions (provider_id, start_time) WHERE status = 'scheduled';
CREATE TABLE IF NOT EXISTS group_session_attendees (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES group_sessions(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  status varchar(12) NOT NULL CHECK (status IN ('booked', 'waitlisted', 'attended', 'no_show', 'cancelled')),
  waitlist_position integer,
  appointment_id uuid,
  booked_via varchar(10) NOT NULL DEFAULT 'staff',
  booked_at timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz,
  UNIQUE (session_id, patient_id)
);
CREATE INDEX IF NOT EXISTS idx_group_attendees_patient ON group_session_attendees (patient_id);
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS group_session_id uuid;
CREATE INDEX IF NOT EXISTS idx_appointments_group ON appointments (group_session_id) WHERE group_session_id IS NOT NULL;

-- 3. Patient memberships: recurring plans billed by invoice each period, or by card through the
--    practice's own Stripe account (Stripe Connect subscription).
CREATE TABLE IF NOT EXISTS membership_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name varchar(120) NOT NULL,
  description text,
  price numeric(12,2) NOT NULL CHECK (price >= 0),
  billing_interval varchar(10) NOT NULL DEFAULT 'month' CHECK (billing_interval IN ('month', 'quarter', 'year')),
  included_sessions integer CHECK (included_sessions IS NULL OR included_sessions >= 0),
  included_offering_ids uuid[] NOT NULL DEFAULT '{}',
  discount_percent numeric(5,2) NOT NULL DEFAULT 0 CHECK (discount_percent BETWEEN 0 AND 100),
  signup_fee numeric(12,2) NOT NULL DEFAULT 0 CHECK (signup_fee >= 0),
  min_term_periods integer NOT NULL DEFAULT 1 CHECK (min_term_periods BETWEEN 1 AND 36),
  available_online boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS patient_memberships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  plan_id uuid NOT NULL REFERENCES membership_plans(id),
  status varchar(16) NOT NULL DEFAULT 'active' CHECK (status IN ('pending_payment', 'active', 'past_due', 'cancelled', 'ended')),
  billing_method varchar(8) NOT NULL DEFAULT 'invoice' CHECK (billing_method IN ('invoice', 'card')),
  price numeric(12,2) NOT NULL,
  billing_interval varchar(10) NOT NULL,
  included_sessions integer,
  start_date date NOT NULL,
  current_period_start date,
  current_period_end date,
  sessions_used integer NOT NULL DEFAULT 0,
  cancel_at_period_end boolean NOT NULL DEFAULT false,
  cancelled_at timestamptz,
  ended_at timestamptz,
  stripe_subscription_id varchar(255),
  stripe_customer_id varchar(255),
  checkout_session_id varchar(255),
  notes text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_patient_memberships_patient ON patient_memberships (patient_id, status);
CREATE INDEX IF NOT EXISTS idx_patient_memberships_due ON patient_memberships (current_period_end) WHERE status IN ('active', 'past_due');
CREATE UNIQUE INDEX IF NOT EXISTS patient_memberships_stripe_sub ON patient_memberships (stripe_subscription_id) WHERE stripe_subscription_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS membership_usage (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  membership_id uuid NOT NULL REFERENCES patient_memberships(id) ON DELETE CASCADE,
  appointment_id uuid UNIQUE,
  period_start date NOT NULL,
  used_at timestamptz NOT NULL DEFAULT now(),
  note text
);
ALTER TABLE billing_invoices ADD COLUMN IF NOT EXISTS membership_id uuid;
ALTER TABLE billing_invoices ADD COLUMN IF NOT EXISTS membership_period_start date;
CREATE UNIQUE INDEX IF NOT EXISTS billing_invoices_membership_period ON billing_invoices (membership_id, membership_period_start) WHERE membership_id IS NOT NULL;
ALTER TABLE billing_payments ADD COLUMN IF NOT EXISTS stripe_invoice_id varchar(255);
CREATE UNIQUE INDEX IF NOT EXISTS billing_payments_stripe_invoice ON billing_payments (stripe_invoice_id) WHERE stripe_invoice_id IS NOT NULL;
$ddl$;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'aureoncare_app') THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I.practice_foods, %I.meal_plans, %I.meal_plan_items, %I.group_sessions, %I.group_session_attendees, %I.membership_plans, %I.patient_memberships, %I.membership_usage TO aureoncare_app', s, s, s, s, s, s, s, s);
    END IF;
    EXECUTE format('CREATE TABLE IF NOT EXISTS %I.schema_migrations (version integer PRIMARY KEY, name text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())', s);
    EXECUTE format('INSERT INTO %I.schema_migrations (version, name) VALUES (23, %L) ON CONFLICT (version) DO NOTHING', s, '023_nutrition_groups_memberships.sql');
    done := done + 1;
  END LOOP;
  SET search_path TO public;
  RAISE NOTICE '113 nutrition, groups, memberships: applied in % schema(s); % skipped', done, skipped;
END $fan$;

CREATE TABLE IF NOT EXISTS public.schema_migrations (
  filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now(), executed BOOLEAN NOT NULL DEFAULT TRUE);
INSERT INTO public.schema_migrations (filename, executed) VALUES ('113_nutrition_groups_memberships.sql', TRUE)
ON CONFLICT (filename) DO NOTHING;
