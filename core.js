/* Spill the Beans: core engine (no DOM).
   Parses pasted ingredient lines, matches them to USDA foods, converts amounts to grams,
   adds up nutrients and applies the FDA Nutrition Facts rounding rules.
   Works in the browser (window.SB) and in Node (module.exports) for testing. */
(function (root) {
  'use strict';

  const NUT = ['kcal', 'fat', 'sat', 'trans', 'chol', 'na', 'carb', 'fiber', 'sugar', 'protein', 'vitd', 'ca', 'fe', 'k'];
  const NI = Object.fromEntries(NUT.map((k, i) => [k, i]));

  /* ---------------- text helpers ---------------- */
  const deaccent = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const KEEP_S = new Set(['molasses', 'hummus', 'asparagus', 'couscous', 'swiss', 'grits', 'citrus', 'brussels', 'pancreas', 'octopus', 'series', 'species', 'gas', 'bass', 'glass', 'grass', 'cress', 'watercress', 'his', 'is', 'us', 'plus', 'ss', 'chips']);
  function sing(w) {
    if (w === 'pies') return 'pie';
    if (w.length < 4 || KEEP_S.has(w)) return w === 'chips' ? 'chip' : w;
    if (w.endsWith('ies')) return w.slice(0, -3) + 'y';
    if (w.length >= 5 && w.endsWith('ie')) return w.slice(0, -2) + 'y';
    if (w.endsWith('oes')) return w.slice(0, -2);
    if (w.endsWith('ves') && w !== 'olives' && w !== 'chives' && w !== 'cloves') return w.slice(0, -3) + 'f';
    if (/(ches|shes|sses|xes|zes)$/.test(w)) return w.slice(0, -2);
    if (w.endsWith('s') && !/(ss|us|is)$/.test(w)) return w.slice(0, -1);
    return w;
  }
  const STOP = new Set(['and', 'or', 'with', 'without', 'of', 'the', 'a', 'an', 'in', 'to', 'for', 'from', 'as', 'ns', 'nfs', 'includes', 'include', 'all', 'type', 'types', 'made', 'prepared', 'commercial', 'commercially', 'regular', 'usda', 'program', 'distribution', 'foods', 'food', 'plain', 'other', 'than', 'not', 'added', 'ready', 'serve', 'by', 'on', 'at', 'per', 'its', 'w', 'x']);
  function toks(s) {
    return deaccent(s.toLowerCase()).replace(/&/g, ' and ').replace(/[^a-z0-9%]+/g, ' ').trim().split(' ').filter(Boolean).map(sing);
  }

  /* ---------------- database ---------------- */
  let DB = null;
  const BABY_W = new Set([9002, 9004, 9006, 9008, 9010, 9012, 9202, 9204, 9402, 9404, 9007, 9602]);
  function initDB(raw) {
    const foods = raw.foods.map((r, ix) => {
      const [id, name, cat, src, n, p, add] = r;
      const segs = name.split(',').map(s => toks(s));
      const all = [];
      segs.forEach((sg, si) => sg.forEach(t => { if (!STOP.has(t)) all.push([t, si]); }));
      return { ix, id, name, cat: raw.cats[cat], src, n, p, add, tk: all, nt: all.length, caps: /\b[A-Z][A-Z'&]{2,}/.test(name) };
    });
    const byId = new Map(foods.map(f => [f.id, f]));
    // prefix index: first 3 letters of every token -> food indexes
    const pre = new Map();
    foods.forEach(f => f.tk.forEach(([t]) => {
      for (const key of [t.slice(0, 3)]) {
        let a = pre.get(key); if (!a) pre.set(key, a = new Set()); a.add(f.ix);
      }
    }));
    // aliases: token-array form for phrase matching
    const alias = Object.entries(raw.alias).map(([phrase, id]) => ({ phrase, t: toks(phrase), id })).filter(a => byId.has(a.id));
    alias.sort((a, b) => b.t.length - a.t.length || b.phrase.length - a.phrase.length);
    const aliasIds = new Set(alias.map(a => a.id));
    DB = { foods, byId, pre, alias, aliasIds, cats: raw.cats, source: raw.source };
    return DB;
  }

  /* ---------------- units ---------------- */
  const TSP = 4.92892159375;
  const VOL = { tsp: TSP, tbsp: 3 * TSP, cup: 48 * TSP, floz: 6 * TSP, pint: 96 * TSP, quart: 192 * TSP, gallon: 768 * TSP, ml: 1, l: 1000, pinch: TSP / 16, dash: TSP / 8, drop: 0.05, smidgen: TSP / 32, handful: 24 * TSP };
  const MASS = { g: 1, kg: 1000, mg: 0.001, oz: 28.349523125, lb: 453.59237 };
  const UNIT_LABEL = { tsp: 'tsp', tbsp: 'tbsp', cup: 'cup', floz: 'fl oz', pint: 'pint', quart: 'quart', gallon: 'gallon', ml: 'mL', l: 'L', pinch: 'pinch', dash: 'dash', drop: 'drop', smidgen: 'smidgen', handful: 'handful (about 1/2 cup)', g: 'g', kg: 'kg', mg: 'mg', oz: 'oz', lb: 'lb' };
  // unit words -> canonical. count units map to a portion-label regex
  const UNIT_WORDS = [
    ['fluid ounces', 'floz'], ['fluid ounce', 'floz'], ['fl. oz.', 'floz'], ['fl. oz', 'floz'], ['fl oz', 'floz'], ['fl.oz.', 'floz'], ['fl.oz', 'floz'], ['floz', 'floz'],
    ['tablespoons', 'tbsp'], ['tablespoon', 'tbsp'], ['tbsps', 'tbsp'], ['tbsp', 'tbsp'], ['tbs', 'tbsp'], ['tbl', 'tbsp'], ['tbls', 'tbsp'],
    ['teaspoons', 'tsp'], ['teaspoon', 'tsp'], ['tsps', 'tsp'], ['tsp', 'tsp'],
    ['cups', 'cup'], ['cup', 'cup'], ['c', 'cup'],
    ['pints', 'pint'], ['pint', 'pint'], ['pt', 'pint'], ['quarts', 'quart'], ['quart', 'quart'], ['qt', 'quart'], ['gallons', 'gallon'], ['gallon', 'gallon'], ['gal', 'gallon'],
    ['milliliters', 'ml'], ['milliliter', 'ml'], ['millilitres', 'ml'], ['millilitre', 'ml'], ['ml', 'ml'], ['cc', 'ml'],
    ['liters', 'l'], ['liter', 'l'], ['litres', 'l'], ['litre', 'l'], ['l', 'l'],
    ['pinches', 'pinch'], ['pinch', 'pinch'], ['dashes', 'dash'], ['dash', 'dash'], ['drops', 'drop'], ['drop', 'drop'], ['smidgen', 'smidgen'],
    ['kilograms', 'kg'], ['kilogram', 'kg'], ['kg', 'kg'], ['grams', 'g'], ['gram', 'g'], ['gr', 'g'], ['gm', 'g'], ['g', 'g'], ['milligrams', 'mg'], ['mg', 'mg'],
    ['ounces', 'oz'], ['ounce', 'oz'], ['oz', 'oz'], ['pounds', 'lb'], ['pound', 'lb'], ['lbs', 'lb'], ['lb', 'lb'],
    // count-style units (matched against the food's USDA portions)
    ['sticks', '#stick'], ['stick', '#stick'], ['cloves', '#clove'], ['clove', '#clove'], ['slices', '#slice'], ['slice', '#slice'],
    ['cans', '#can'], ['can', '#can'], ['jars', '#jar'], ['jar', '#jar'], ['packages', '#package'], ['package', '#package'], ['pkgs', '#package'], ['pkg', '#package'],
    ['packets', '#package'], ['packet', '#package'], ['sachets', '#package'], ['sachet', '#package'], ['pouches', '#package'], ['pouch', '#package'], ['tubs', '#container'], ['tub', '#container'], ['envelopes', '#package'], ['envelope', '#package'], ['bags', '#bag'], ['bag', '#bag'], ['boxes', '#box'], ['box', '#box'],
    ['containers', '#container'], ['container', '#container'], ['bottles', '#bottle'], ['bottle', '#bottle'], ['bunches', '#bunch'], ['bunch', '#bunch'],
    ['heads', '#head'], ['head', '#head'], ['stalks', '#stalk'], ['stalk', '#stalk'], ['ribs', '#stalk'], ['rib', '#stalk'], ['sprigs', '#sprig'], ['sprig', '#sprig'],
    ['pieces', '#piece'], ['piece', '#piece'], ['pcs', '#piece'], ['pc', '#piece'], ['scoops', '#scoop'], ['scoop', '#scoop'], ['leaves', '#leaf'], ['leaf', '#leaf'],
    ['links', '#link'], ['link', '#link'], ['strips', '#strip'], ['strip', '#strip'], ['fillets', '#fillet'], ['fillet', '#fillet'], ['bars', '#bar'], ['bar', '#bar'],
    ['squares', '#square'], ['square', '#square'], ['ears', '#ear'], ['ear', '#ear'], ['wedges', '#wedge'], ['wedge', '#wedge'], ['cubes', '#cube'], ['cube', '#cube'],
    ['loaves', '#loaf'], ['loaf', '#loaf'], ['handfuls', 'handful'], ['handful', 'handful'], ['tortillas', '#tortilla'], ['sheets', '#sheet'], ['sheet', '#sheet'],
    ['extra-large', '#xl'], ['extra large', '#xl'], ['x-large', '#xl'], ['jumbo', '#jumbo'], ['large', '#large'], ['lg', '#large'], ['medium', '#medium'], ['med', '#medium'], ['small', '#small'], ['sm', '#small'], ['whole', '#whole'], ['each', '#whole']
  ].sort((a, b) => b[0].length - a[0].length);
  const COUNT_RX = {
    stick: /stick/, clove: /clove/, slice: /slice/, can: /\bcan\b/, jar: /jar/, package: /package|packet|envelope|pkg/, bag: /\bbag\b/, box: /\bbox\b/, container: /container|carton/, bottle: /bottle/,
    bunch: /bunch/, head: /\bhead\b/, stalk: /stalk|rib/, sprig: /sprig/, piece: /piece/, scoop: /scoop/, leaf: /leaf|leaves/, link: /link/, strip: /strip|slice/, fillet: /fillet/,
    bar: /\bbar\b/, square: /square/, ear: /\bear\b/, wedge: /wedge/, cube: /cube/, loaf: /loaf/, handful: /handful/, tortilla: /tortilla/, sheet: /sheet/
  };
  const SIZE = { xl: /extra large|x-large|extra-large/, jumbo: /jumbo/, large: /large/, medium: /medium/, small: /small/, whole: /whole/ };

  function volOfPortion(label, amt) {
    const l = label.toLowerCase().trim();
    let m;
    if ((m = /^(fl\.? ?oz|fluid ounces?)\b/.exec(l))) return { ml: amt * VOL.floz, unit: 'floz' };
    if ((m = /^(cups?|c\b)/.exec(l))) return { ml: amt * VOL.cup, unit: 'cup' };
    if ((m = /^(tbsp|tablespoons?|tbs)\b/.exec(l))) return { ml: amt * VOL.tbsp, unit: 'tbsp' };
    if ((m = /^(tsp|teaspoons?)\b/.exec(l))) return { ml: amt * VOL.tsp, unit: 'tsp' };
    if ((m = /^(quarts?|qt)\b/.exec(l))) return { ml: amt * VOL.quart, unit: 'quart' };
    if ((m = /^(pints?)\b/.exec(l))) return { ml: amt * VOL.pint, unit: 'pint' };
    if ((m = /^(liters?|litres?)\b/.exec(l))) return { ml: amt * VOL.l, unit: 'l' };
    if ((m = /^(ml|milliliters?)\b/.exec(l))) return { ml: amt * VOL.ml, unit: 'ml' };
    // "serving 2 tbsp", "serving 1/2 cup"
    if ((m = /^serving\s*\(?\s*(\d+(?:\.\d+)?|\d+\/\d+)\s*(tbsp|tsp|cup|fl oz)/.exec(l))) {
      const q = m[1].includes('/') ? m[1].split('/').reduce((a, b) => a / b) : +m[1];
      const u = m[2] === 'fl oz' ? 'floz' : m[2];
      return { ml: amt * q * VOL[u], unit: u };
    }
    return null;
  }
  // classify a food's portions once
  function portionsOf(f) {
    if (f._por) return f._por;
    f._por = f.p.map(([amt, label, g], i) => {
      const v = volOfPortion(label, amt);
      const l = label.toLowerCase();
      const bad = /yield|without refuse|with refuse|cubic inch|surface inch|guideline|in shell|with pits/.test(l);
      return { i, amt, label, g, vol: v, per: g / amt, l, bad, whipped: /whipped/.test(l) && !/fluid/.test(l) };
    });
    return f._por;
  }
  function fmtAmt(a) {
    if (a == null || isNaN(a)) return '';
    const w = Math.floor(a + 1e-9), fr = a - w;
    const F = [[0, ''], [1 / 8, '1/8'], [1 / 4, '1/4'], [1 / 3, '1/3'], [3 / 8, '3/8'], [1 / 2, '1/2'], [5 / 8, '5/8'], [2 / 3, '2/3'], [3 / 4, '3/4'], [7 / 8, '7/8'], [1, '']];
    for (const [v, s] of F) if (Math.abs(fr - v) < 0.02) {
      if (v === 1) return String(w + 1);
      return (w ? w + (s ? ' ' : '') : '') + (s || (w ? '' : '0'));
    }
    return String(Math.round(a * 100) / 100);
  }

  /* ---------------- quantity parsing ---------------- */
  const UFR = { '½': '1/2', '⅓': '1/3', '⅔': '2/3', '¼': '1/4', '¾': '3/4', '⅕': '1/5', '⅖': '2/5', '⅗': '3/5', '⅘': '4/5', '⅙': '1/6', '⅚': '5/6', '⅛': '1/8', '⅜': '3/8', '⅝': '5/8', '⅞': '7/8' };
  const WORDNUM = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, dozen: 12, half: 0.5, quarter: 0.25 };
  const NUMRX = '(?:\\d+\\s+\\d+\\/\\d+|\\d+\\/\\d+|\\d*\\.\\d+|\\d+)';
  function num(s) {
    s = s.trim();
    if (/^\d+\s+\d+\/\d+$/.test(s)) { const [w, f] = s.split(/\s+/); const [a, b] = f.split('/'); return +w + a / b; }
    if (/^\d+\/\d+$/.test(s)) { const [a, b] = s.split('/'); return b == 0 ? NaN : a / b; }
    return parseFloat(s);
  }
  function prep(line) {
    let s = line.replace(/\u00a0/g, ' ').replace(/[\u2012\u2013\u2014\u2212]/g, '-').replace(/\u2044/g, '/');
    s = s.replace(/(\d)\s*([½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞])/g, (m, d, f) => d + ' ' + UFR[f]).replace(/[½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞]/g, f => UFR[f]);
    s = s.replace(/^\s*(?:[-*•·▢☐□◻✓✔>]+|\d+[.)](?=\s+\d))\s*/, '');
    s = s.replace(/(\d)-(\d+\/\d+)/g, '$1 $2');          // 1-1/2 -> 1 1/2
    s = s.replace(/(\d)\s*(?=(?:g|kg|mg|ml|l|oz|lb|lbs|tbsp|tsp|c)\b)/gi, '$1 ');  // 200g -> 200 g
    s = s.replace(/\s+/g, ' ').trim();
    return s;
  }
  const NOTE_WORDS = ['to taste', 'optional', 'for garnish', 'as needed', 'for serving', 'for dusting', 'for greasing', 'for the pan', 'for frying', 'if desired', 'or to taste', 'for decorating', 'for decoration', 'for topping', 'for drizzling', 'for dipping', 'for sprinkling', 'for brushing', 'for rolling'];
  const ZERO_RX = /\b(to taste|as needed|optional|if desired|for (garnish|serving|dusting|greasing|the pan|frying|decorating|decoration|topping|drizzling|dipping|sprinkling|brushing|rolling))\b/i;
  const PREP_WORDS = new Set(['chopped', 'diced', 'minced', 'sliced', 'shredded', 'grated', 'melted', 'softened', 'cold', 'warm', 'warmed', 'hot', 'boiling', 'fresh', 'freshly', 'finely', 'roughly', 'coarsely', 'thinly', 'thickly', 'lightly', 'packed', 'firmly', 'loosely', 'sifted', 'divided', 'beaten', 'whisked', 'cubed', 'peeled', 'seeded', 'cored', 'halved', 'quartered', 'drained', 'rinsed', 'crushed', 'mashed', 'pureed', 'heaping', 'heaped', 'level', 'scant', 'generous', 'good', 'quality', 'store', 'bought', 'homemade', 'organic', 'room', 'temperature', 'about', 'approximately', 'approx', 'plus', 'more', 'extra', 'trimmed', 'pitted', 'stemmed', 'deveined', 'thawed', 'frozen', 'canned', 'jarred', 'ripe', 'very', 'well', 'into', 'inch', 'pieces', 'piece', 'chunks', 'cut', 'torn', 'separated', 'room-temperature', 'cooled', 'chilled', 'toasted', 'roasted', 'dry', 'dried', 'uncooked', 'raw', 'cooked', 'unsalted', 'salted', 'boneless', 'skinless', 'lean', 'whole', 'ground', 'large', 'medium', 'small', 'big', 'little', 'baby', 'mini', 'plain', 'pure', 'real', 'favorite', 'your', 'choice', 'any', 'kind', 'brand', 'such', 'like', 'preferably', 'old', 'fashioned', 'rolled', 'quick', 'cooking', 'strong', 'fast', 'action', 'instant', 'active', 'rapid', 'rise', 'virgin', 'semi', 'bittersweet', 'nestle', 'toll', 'house', 'kraft', 'hershey', 'stick', 'sticks', 'can', 'cans', 'package', 'packages', 'bag', 'jar', 'box', 'container', 'bottle', 'clove', 'cloves', 'slice', 'slices', 'head', 'bunch', 'stalk', 'stalks', 'sprig', 'sprigs', 'oz', 'ounce', 'ounces', 'lb', 'pound', 'g', 'ml', 'cup', 'cups', 'tbsp', 'tsp']);

  function parseLine(raw) {
    const out = { raw, qty: null, unit: null, size: null, inner: null, name: '', note: '', skip: false, zero: false, header: false };
    let s = prep(raw);
    if (!s) { out.skip = true; return out; }
    if (/^(ingredients?|directions|instructions|method|steps?|notes?|equipment|for the [^:]{0,30}|[^0-9]{1,40}):$/i.test(s) || /^(ingredients|directions|instructions|method)$/i.test(s)) { out.skip = true; out.header = true; return out; }
    if (/^(step \d|\d+\.\s+[A-Z][a-z]+ )/.test(s) && s.length > 60) { out.skip = true; return out; }
    let low = s.toLowerCase();
    for (const w of NOTE_WORDS) if (low.includes(w)) { out.note += (out.note ? '; ' : '') + w; }
    // leading quantity
    let m = new RegExp('^(' + NUMRX + ')(?:\\s*(?:-|to|or)\\s*(' + NUMRX + '))?\\s*').exec(s);
    if (m) {
      const a = num(m[1]); const b = m[2] ? num(m[2]) : null;
      out.qty = b != null && b > a ? (a + b) / 2 : a;
      if (b != null && b > a) out.note += (out.note ? '; ' : '') + `range ${m[1]}-${m[2]}, used the middle`;
      s = s.slice(m[0].length);
    } else {
      const w = /^(a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|dozen|half|quarter)\b\s*(?:of\s+)?/i.exec(s);
      if (w) {
        out.qty = WORDNUM[w[1].toLowerCase()];
        s = s.slice(w[0].length);
        const d = /^dozen\b\s*/i.exec(s); if (d) { out.qty *= 12; s = s.slice(d[0].length); }
      }
    }
    // a parenthetical package size right after the number: 1 (15 oz) can
    const inner = () => {
      const p = new RegExp('^\\(\\s*(' + NUMRX + ')\\s*-?\\s*(fl\\.? ?oz\\.?|fluid ounces?|ounces?|oz\\.?|grams?|g|ml|lbs?\\.?|pounds?|kg|cups?|tbsp|tsp|sticks?)\\b[^)]*\\)\\s*', 'i').exec(s);
      if (p) {
        const u = canonUnit(p[2]);
        if (u) out.inner = { qty: num(p[1]), unit: u };
        s = s.slice(p[0].length);
        return true;
      }
      return false;
    };
    inner();
    // "1 x 7g sachet" -> one 7 g sachet
    const xm = new RegExp('^x\\s*(' + NUMRX + ')\\s*(g|grams?|oz|ml|kg|lbs?)\\b\\.?\\s*', 'i').exec(s);
    if (xm) { const cu = canonUnit(xm[2]); if (cu) out.inner = { qty: num(xm[1]), unit: cu }; s = s.slice(xm[0].length); }
    // unit
    const u = readUnit(s);
    if (u) {
      if (u.unit.startsWith('#') && SIZE[u.unit.slice(1)]) out.size = u.unit.slice(1);
      else out.unit = u.unit;
      s = s.slice(u.len);
      // size after a count unit or before one: "2 large eggs", "1 medium onion", "1 large can"
      const u2 = readUnit(s);
      if (u2 && !(u2.unit.startsWith('#') && SIZE[u2.unit.slice(1)]) && out.size && !out.unit) { out.unit = u2.unit; s = s.slice(u2.len); }
      else if (u2 && u2.unit.startsWith('#') && SIZE[u2.unit.slice(1)] && !out.size) { out.size = u2.unit.slice(1); s = s.slice(u2.len); }
    }
    inner();
    s = s.replace(/^(of|of the)\s+/i, '');
    // trailing quantity form: "Flour - 2 cups" or "Flour: 2 cups"
    if (out.qty == null) {
      const t = new RegExp('^(.*?)[:\\-]?\\s+(' + NUMRX + ')\\s*([a-zA-Z. ]{0,14})$').exec(s);
      if (t && /[a-z]/i.test(t[1])) {
        const uu = readUnit(t[3] || '');
        out.qty = num(t[2]); s = t[1];
        if (uu) { if (uu.unit.startsWith('#') && SIZE[uu.unit.slice(1)]) out.size = uu.unit.slice(1); else out.unit = uu.unit; }
      }
    }
    // notes after the first comma, and parentheticals
    let name = s;
    const paren = [];
    name = name.replace(/\(([^)]*)\)/g, (mm, x) => { paren.push(x); return ' '; });
    // a mass in a later parenthetical is precise: "2 cups (250 g) flour"
    for (const x of paren) {
      const pm = new RegExp('^\\s*(?:about\\s+)?(' + NUMRX + ')\\s*(g|grams?|oz|ounces?|ml|kg|lbs?)\\b', 'i').exec(x);
      if (pm && !out.inner) { const cu = canonUnit(pm[2]); if (cu) out.inner = { qty: num(pm[1]), unit: cu, alt: true }; }
    }
    const ci = name.indexOf(',');
    if (ci > 0) { out.note = (name.slice(ci + 1).trim() + (out.note ? '; ' + out.note : '')).replace(/^[;\s]+/, ''); name = name.slice(0, ci); }
    name = name.replace(/\b(to taste|optional|as needed|if desired|divided|for (garnish|serving|dusting|greasing|frying|decorating|decoration|topping|drizzling|dipping|sprinkling))\b/gi, ' ');
    name = name.replace(/\s+-\s+.*$/, '').replace(/[*†]+/g, '').replace(/\s+/g, ' ').trim().replace(/^[\-:.,;\s]+|[\-:.,;\s]+$/g, '');
    out.name = name;
    if (!name) { out.skip = true; return out; }
    if (out.qty == null) {
      if (ZERO_RX.test(raw)) { out.zero = true; out.qty = 0; }
    }
    return out;
  }
  function canonUnit(w) {
    w = w.toLowerCase().replace(/\.$/, '').trim();
    for (const [k, v] of UNIT_WORDS) if (w === k) return v;
    return null;
  }
  function readUnit(s) {
    const low = s.toLowerCase();
    for (const [k, v] of UNIT_WORDS) {
      if (low.startsWith(k)) {
        const nx = low.charAt(k.length);
        if (nx && /[a-z]/.test(nx)) continue;  // must end at a word boundary
        // "c" and "l", "g" alone are risky: only accept when followed by space/period and something more
        if ((k === 'c' || k === 'l' || k === 'g' || k === 'sm' || k === 'pc') && !/^[a-z]\.?\s+\S/i.test(s)) continue;
        // keep "T" vs "t" for tbsp/tsp
        let unit = v;
        let len = k.length;
        if (s.charAt(len) === '.') len++;
        return { unit, len: len + (s.slice(len).match(/^\s*/)[0].length) };
      }
    }
    const t = /^(T|Tb|t)\.?\s+/.exec(s);
    if (t) return { unit: t[1] === 't' ? 'tsp' : 'tbsp', len: t[0].length };
    return null;
  }

  /* ---------------- matching ---------------- */
  const COOK = /\b(cooked|baked|fried|roasted|grilled|boiled|steamed|broiled|braised|stewed|canned|toasted|sauteed)\b/;
  function aliasHit(qt) {
    for (const a of DB.alias) {
      const n = a.t.length;
      for (let i = 0; i + n <= qt.length; i++) {
        let ok = true;
        for (let j = 0; j < n; j++) if (qt[i + j] !== a.t[j]) { ok = false; break; }
        if (ok) return { a, start: i, end: i + n };
      }
    }
    return null;
  }
  const FORM = new Set(['juice', 'sauce', 'soup', 'drink', 'beverage', 'mix', 'powder', 'flour', 'oil', 'butter', 'milk', 'syrup', 'cereal', 'bar', 'candy', 'candie', 'cookie', 'cake', 'pie', 'bread', 'dressing', 'spread', 'paste', 'chip', 'cracker', 'puff', 'babyfood', 'flavored', 'substitute', 'imitation', 'pudding', 'salad', 'sandwich', 'pizza', 'dinner', 'entree', 'meal', 'stew', 'casserole', 'nectar', 'jam', 'jelly', 'pickle', 'seasoning', 'gravy', 'dip', 'smoothie', 'shake', 'muffin', 'roll', 'biscuit', 'frosting', 'topping', 'filling', 'leaf', 'leave', 'seed', 'kernel', 'bran', 'germ', 'starch', 'extract', 'concentrate', 'dehydrated', 'liver', 'giblet', 'skin', 'fat', 'broth', 'stock', 'vinegar', 'wine', 'beer', 'liqueur', 'yogurt', 'cheese', 'cream']);
  const SOFT = new Set(['frozen', 'canned', 'dried', 'dry', 'cooked', 'uncooked', 'raw', 'roasted', 'toasted', 'salted', 'unsalted', 'ground', 'whole', 'boneless', 'skinless', 'lean', 'plain', 'mashed', 'fresh', 'baby', 'mini', 'sweetened', 'unsweetened', 'low', 'fat', 'nonfat', 'reduced', 'light', 'smoked', 'grilled', 'baked', 'fried', 'boiled', 'steamed', 'shredded', 'sliced', 'crushed']);
  function scoreFood(f, Q, qstr, ctx, soft) {
    let sc = 0, matched = 0;
    const used = new Set();
    const tokScore = (q) => {
      let best = 0, bi = -1;
      for (let k = 0; k < f.tk.length; k++) {
        const [t, si] = f.tk[k];
        const w = si === 0 ? 1 : si === 1 ? 0.92 : si === 2 ? 0.75 : 0.6;
        let s = 0;
        if (t === q) s = 10;
        else if (q.length >= 4 && t.startsWith(q)) s = 6.5;
        else if (t.length >= 6 && q.startsWith(t)) s = 5;
        else if (q.length >= 5 && t.includes(q)) s = 5;
        s *= w;
        if (s > best) { best = s; bi = k; }
      }
      return [best, bi];
    };
    for (const q of Q) {
      const [best, bi] = tokScore(q);
      if (best > 0) { sc += best; matched++; used.add(bi); } else sc -= 7;
    }
    if (!matched) return -1e9;
    if (soft) for (const q of soft) { const [best, bi] = tokScore(q); if (best > 0) { sc += best * 0.4; used.add(bi); } else sc -= 0.3; }
    const extra = f.nt - used.size;
    sc -= extra * 0.85;
    let formPen = 0;
    for (let k = 0; k < f.tk.length; k++) if (!used.has(k) && FORM.has(f.tk[k][0])) formPen++;
    sc -= Math.min(formPen, 2) * 3.5;
    if (f.tk.length && Q.includes(f.tk[0][0])) sc += 2;
    const cooked = COOK.test(qstr);
    if (!cooked && /\braw\b/i.test(f.name)) sc += 1.2;
    if (cooked && COOK.test(f.name.toLowerCase())) sc += 2;
    if (DB.aliasIds.has(f.id)) sc += 3.5;
    if (f.src === 0) {
      const c = f.cat;
      if (c === 'Baby Foods') sc -= /\bbaby\b/.test(qstr) ? 0 : 30;
      else if (c === 'American Indian/Alaska Native Foods') sc -= 14;
      else if (c === 'Fast Foods' || c === 'Restaurant Foods') sc -= 7;
      else if (c === 'Branded Food Products Database') sc -= 4;
      if (ctx === 'ingredient') sc += 1;
    } else {
      if (/^Baby|^Formula|Human milk/.test(f.name) || /^Baby food|^Formula|Human milk/.test(f.cat)) sc -= /\b(baby|infant|formula)\b/.test(qstr) ? 0 : 30;
    }
    if (f.caps) sc -= 2.5;
    return sc;
  }
  function candidates(Q) {
    const set = new Set();
    for (const q of Q) {
      const a = DB.pre.get(q.slice(0, 3));
      if (a) for (const i of a) set.add(i);
    }
    return set;
  }
  function rank(Q, soft, qstr, n, ctx) {
    const res = [];
    for (const i of candidates(Q)) {
      const f = DB.foods[i];
      const s = scoreFood(f, Q, qstr, ctx, soft);
      if (s > -1e8) res.push([s, f]);
    }
    res.sort((a, b) => b[0] - a[0] || a[1].name.length - b[1].name.length);
    return res.slice(0, n).map(r => ({ food: r[1], score: r[0] }));
  }
  function search(text, n = 30, ctx = 'search') {
    if (!DB) return [];
    const qstr = deaccent(text.toLowerCase());
    const all = toks(text).filter(t => !STOP.has(t));
    let Q = all.filter(t => !SOFT.has(t)); let soft = all.filter(t => SOFT.has(t));
    if (!Q.length) { Q = soft; soft = []; }
    if (!Q.length) return [];
    return rank(Q, soft, qstr, n, ctx);
  }
  const explains = (f, r) => f.tk.some(([t]) => t === r || (r.length >= 4 && (t.startsWith(r) || (r.length >= 5 && t.includes(r)))));
  // Ingredient name -> best food plus alternatives and a confidence
  function matchName(name, note) {
    const clean = deaccent(name.toLowerCase())
      .replace(/\b(\w+) or (\w+) (\w+)$/, (m, a, b, c) => `${a} ${c}`)   // vegetable or canola oil -> vegetable oil
      .replace(/\s+or\s+.*$/, '')                                         // butter or margarine -> butter
      .replace(/\s+and\s+.*$/, m => /salt and (black )?pepper/.test(name.toLowerCase()) ? '' : m)
      .replace(/\bsalt and (black )?pepper\b/, 'salt');
    const qt = toks(clean);
    const hit = aliasHit(qt);
    const isPrep = t => PREP_WORDS.has(t) || PREP_WORDS.has(t + 's');
    const content = qt.filter(t => !STOP.has(t) && !isPrep(t));
    const soft = qt.filter(t => SOFT.has(t));
    const Q = content.length ? content : qt.filter(t => !STOP.has(t) && !SOFT.has(t));
    const qstr = qt.join(' ');
    let list = Q.length ? rank(Q, soft, qstr, 12, 'ingredient') : [];
    let best = null, conf = 'none';
    if (hit) {
      const af = DB.byId.get(hit.a.id);
      const covered = new Set(qt.slice(hit.start, hit.end));
      const after = qt.slice(hit.end).filter(t => !STOP.has(t) && !isPrep(t) && !covered.has(t));
      const before = qt.slice(0, hit.start).filter(t => !STOP.has(t) && !isPrep(t) && !covered.has(t));
      const top = list[0];
      if (!after.length && !before.length) { best = af; conf = 'high'; }
      else if (!after.length) {
        // extra describing words in front: "strong white bread flour", "Toll House chocolate morsels"
        const ae = list.find(r => r.food.id === af.id);
        const better = list.find(r => r.food.id !== af.id && r.score > 12 && r.score > (ae ? ae.score : 0) && before.every(w => explains(r.food, w)) && qt.slice(hit.start, hit.end).every(w => STOP.has(w) || explains(r.food, w)));
        if (better) { best = better.food; conf = 'medium'; }
        else { best = af; conf = 'medium'; }
      } else {
        // a word after the match usually means the matched word is only a describer: "water chestnuts", "peanut butter puffs"
        if (top && top.food.id !== af.id && after.every(r => explains(top.food, r))) { best = top.food; conf = top.score > 12 ? 'medium' : 'low'; }
        else { best = top ? top.food : af; conf = 'low'; }
      }
      if (!list.some(r => r.food.id === af.id)) list.splice(best.id === af.id ? 0 : 1, 0, { food: af, score: 99 });
      list = [{ food: best, score: 100 }, ...list.filter(r => r.food.id !== best.id)];
    } else if (list.length) {
      const top = list[0];
      const all = Q.every(q => explains(top.food, q));
      best = top.food;
      conf = all && top.score > 8 ? 'medium' : 'low';
    }
    return { food: best, conf, alts: list.slice(0, 10).map(r => r.food) };
  }

  /* ---------------- amount -> grams ---------------- */
  const MOD_WORDS = ['packed', 'unpacked', 'sifted', 'unsifted', 'chopped', 'diced', 'sliced', 'shredded', 'grated', 'mashed', 'crushed', 'melted', 'whipped', 'cubed', 'cubes', 'halves', 'pureed', 'minced', 'crumbled', 'slivered', 'ground', 'whole', 'leaves', 'pieces', 'chips', 'mini', 'large', 'flaked', 'drained', 'cooked', 'uncooked'];
  function bestVolPortion(f, unit, textMods) {
    const P = portionsOf(f).filter(p => p.vol && p.g > 0 && !p.bad);
    if (!P.length) return null;
    let best = null, bs = -1e9;
    for (const p of P) {
      let s = 0;
      if (p.vol.unit === unit) s += 2;
      if (p.vol.unit === 'cup') s += 1;
      const mods = MOD_WORDS.filter(w => p.l.includes(w));
      for (const w of mods) s += textMods.has(w) || (w === 'cubes' && textMods.has('cubed')) || (w === 'chopped' && textMods.has('minced')) ? 5 : -1.2;
      if (p.whipped && !textMods.has('whipped')) s -= 8;
      if (/brown/.test(f.name.toLowerCase()) && p.l.includes('packed') && !p.l.includes('unpacked') && !textMods.has('unpacked')) s += 3;
      if (/unpacked/.test(p.l) && !textMods.has('unpacked')) s -= 1;
      if (/^(cup|tbsp|tsp|tablespoon|teaspoon|fl oz)$/.test(p.l)) s += 1.5;
      if (s > bs) { bs = s; best = p; }
    }
    return { p: best, dens: best.g / best.vol.ml };
  }
  function bestCountPortion(f, unit, size, nameWords) {
    const P = portionsOf(f).filter(p => !p.vol && !p.bad && p.g > 0);
    if (!P.length) return null;
    const head = toks(f.name.split(',')[0]);
    let best = null, bs = -1e9;
    for (const p of P) {
      let s = 0;
      const l = p.l;
      if (unit) { const rx = COUNT_RX[unit]; if (rx && rx.test(l)) s += 12; else s -= 2; }
      if (size) { if (SIZE[size].test(l) && !(size === 'large' && /extra large/.test(l))) s += 10; else if (/\b(small|medium|large|jumbo)\b/.test(l)) s -= 3; }
      if (!unit && !size) {
        if (/^medium\b|\bmedium\b/.test(l)) s += 6;
        if (/\blarge\b/.test(l) && !/extra/.test(l)) s += head[0] === 'egg' ? 9 : 3;
        if (/\bwhole\b|^fruit\b|^each\b|^item\b/.test(l)) s += 4;
        if (/^(nlea serving|serving)/.test(l)) s -= 1.5;
        if (/slice|wedge|leaf|ring|strip|floweret|spear|sprig|stalk|piece|kernel|halves|cherry tomato/.test(l)) s -= 3;
      }
      const lt = toks(l);
      for (const w of new Set([...head, ...nameWords])) if (w.length > 3 && lt.includes(w)) s += 3;
      if (/extra small|miniature|mini\b/.test(l) && size !== 'small') s -= 1;
      if (!unit && /\b(package|pkg|can|jar|bag|box|container|carton|bottle|pouch|tub|loaf|pint)\b|pie crust \(average|yields/.test(l)) s -= 8;
      if (s > bs) { bs = s; best = p; }
    }
    if (unit && !(COUNT_RX[unit] && COUNT_RX[unit].test(best.l))) return { p: best, weak: true };
    return { p: best, weak: !unit && !size && bs < 3 };
  }
  // Decide the unit object for an ingredient. unit kinds: {k:'mass',u}, {k:'vol',u}, {k:'por',i}
  function resolveAmount(ing) {
    const f = ing.food; const P = parsedOf(ing);
    const mods = new Set(toks(ing.raw).concat((ing.note || '').toLowerCase().split(/\W+/)));
    const nameWords = toks(P.name || '');
    if (P.zero) return { qty: 0, unit: { k: 'mass', u: 'g' }, how: 'to taste' };
    let qty = P.qty == null ? 1 : P.qty;
    const assumedQty = P.qty == null && !['pinch', 'dash', 'drop', 'smidgen'].includes(P.unit);
    const iu = P.inner;
    // a package size or gram weight written in parentheses wins when the main unit is a container or missing
    if (iu && (!P.unit || P.unit.startsWith('#') || iu.alt) && (MASS[iu.unit] || VOL[iu.unit])) {
      if (MASS[iu.unit]) return { qty: (iu.alt ? 1 : qty) * iu.qty, unit: { k: 'mass', u: iu.unit }, how: 'package size', assumedQty };
      return { qty: (iu.alt ? 1 : qty) * iu.qty, unit: { k: 'vol', u: iu.unit }, how: 'package size', assumedQty };
    }
    if (P.unit && MASS[P.unit]) return { qty, unit: { k: 'mass', u: P.unit }, assumedQty };
    if (P.unit && VOL[P.unit]) return { qty, unit: { k: 'vol', u: P.unit }, assumedQty, weak: P.unit === 'handful', how: P.unit === 'handful' ? 'handful' : '' };
    if (!f) return { qty, unit: { k: 'mass', u: 'g' }, how: 'no food', assumedQty };
    const cu = P.unit ? P.unit.slice(1) : null;
    const cp = bestCountPortion(f, cu, P.size, nameWords);
    if (cp) {
      const p = cp.p;
      return { qty: qty, unit: { k: 'por', i: p.i }, weak: cp.weak, assumedQty };
    }
    // no count portions at all: fall back to one cup / one serving
    const vp = bestVolPortion(f, 'cup', mods);
    if (vp) return { qty, unit: { k: 'vol', u: 'cup' }, weak: true, how: 'no count size', assumedQty };
    return { qty: qty * 100, unit: { k: 'mass', u: 'g' }, weak: true, how: 'no size', assumedQty };
  }
  function parsedOf(ing) { return ing.parsed || (ing.parsed = parseLine(ing.raw)); }
  // grams for an ingredient's current qty+unit
  function gramsOf(ing) {
    const f = ing.food, u = ing.unit, q = +ing.qty || 0;
    if (!u) return { g: 0, est: true };
    if (u.k === 'mass') return { g: q * MASS[u.u] };
    if (u.k === 'vol') {
      if (!f) return { g: q * VOL[u.u], est: true, why: 'no food' };
      const mods = new Set(toks(ing.raw || '').concat((ing.note || '').toLowerCase().split(/\W+/)));
      const bp = bestVolPortion(f, u.u, mods);
      if (bp) return { g: q * VOL[u.u] * bp.dens, from: bp.p };
      return { g: q * VOL[u.u] * 1.0, est: true, why: 'no volume' };
    }
    if (u.k === 'por') {
      const p = f && portionsOf(f)[u.i];
      if (!p) return { g: 0, est: true };
      return { g: q * p.per, from: p };
    }
    return { g: 0, est: true };
  }
  function unitText(ing) {
    const u = ing.unit; if (!u) return '';
    if (u.k === 'por') { const p = portionsOf(ing.food)[u.i]; return p ? p.label : ''; }
    return UNIT_LABEL[u.u] || u.u;
  }

  /* ---------------- build ingredient list ---------------- */
  let UID = 1;
  function makeIngredient(raw) {
    const P = parseLine(raw);
    if (P.skip) return null;
    // citrus juice and zest: "1 lime, juiced", "juice of 2 lemons", "zest of 1 orange"
    const fruit = /\b(lemon|lime|orange)s?\b/i.exec(P.name + ' ' + raw);
    const juice = fruit && /\b(juiced|juice of|juice from)\b/i.test(raw) && !/(lemon|lime|orange)\s+juice/i.test(P.name);
    const zest = fruit && /\b(zest|zested|zest of)\b/i.test(raw) && !/zest|peel/i.test(P.name) || (fruit && /^zest\b/i.test(P.name));
    let mname = P.name;
    if (juice) mname = fruit[1].toLowerCase() + ' juice';
    else if (zest) mname = fruit[1].toLowerCase() + ' zest';
    const m = matchName(mname, P.note);
    const ing = { uid: UID++, raw, parsed: P, name: mname, note: P.note, food: m.food, conf: m.conf, alts: m.alts, addOverride: null };
    const a = resolveAmount(ing);
    ing.qty = a.qty; ing.unit = a.unit; ing.weak = !!a.weak; ing.how = a.how || ''; ing.assumedQty = !!a.assumedQty;
    if ((juice || zest) && ing.food && !P.unit && !P.inner) {
      const n = P.qty == null ? 1 : P.qty;
      if (juice) {
        const j = portionsOf(ing.food).find(p => /yields/.test(p.l) && !/wedge/.test(p.l));
        if (j) { ing.unit = { k: 'por', i: j.i }; ing.qty = n; ing.weak = false; ing.assumedQty = false; }
      } else { ing.unit = { k: 'vol', u: 'tbsp' }; ing.qty = n * ({ lemon: 1, lime: 2 / 3, orange: 1.5 }[fruit[1].toLowerCase()] || 1); ing.weak = false; ing.assumedQty = false; }
    }
    return ing;
  }
  function parseRecipe(text) {
    return text.split(/\r?\n/).map(l => l.trim()).filter(Boolean).map(makeIngredient).filter(Boolean);
  }
  function status(ing) {
    if (!ing.food) return 'bad';
    const gg = gramsOf(ing);
    if (ing.parsed && ing.parsed.zero && !ing.qty) return 'zero';
    if (!gg.g && ing.qty) return 'bad';
    if (ing.manual) return 'ok';
    if (ing.conf === 'low' || ing.weak || gg.est || ing.assumedQty) return 'check';
    return 'ok';
  }

  /* ---------------- totals ---------------- */
  function nutrientsFor(ing) {
    const f = ing.food; const out = { g: 0, v: new Array(NUT.length + 1).fill(0), missing: [] };
    if (!f) return out;
    const g = gramsOf(ing).g; out.g = g;
    f.n.forEach((x, i) => { if (x == null) { out.missing.push(NUT[i]); } else out.v[i] = x * g / 100; });
    const add = ing.addOverride == null ? !!f.add : ing.addOverride;
    out.v[NUT.length] = add ? (f.n[NI.sugar] || 0) * g / 100 : 0;   // added sugars
    out.add = add;
    return out;
  }
  function totals(ings) {
    const T = new Array(NUT.length + 1).fill(0); let grams = 0;
    const per = ings.map(ing => { const r = nutrientsFor(ing); r.v.forEach((x, i) => T[i] += x); grams += r.g; return r; });
    return { T, grams, per };
  }

  /* ---------------- FDA rounding (21 CFR 101.9) ---------------- */
  const DV = { fat: 78, sat: 20, chol: 300, na: 2300, carb: 275, fiber: 28, added: 50, protein: 50, vitd: 20, ca: 1300, fe: 18, k: 4700 };
  const r5 = x => Math.round(x / 5) * 5, r10 = x => Math.round(x / 10) * 10, rh = x => Math.round(x * 2) / 2;
  const RULES = {
    kcal: x => x < 5 ? { v: 0, t: '0', rule: 'Under 5 Calories is listed as 0.' } : x <= 50 ? { v: r5(x), t: String(r5(x)), rule: 'From 5 to 50 Calories, round to the nearest 5.' } : { v: r10(x), t: String(r10(x)), rule: 'Above 50 Calories, round to the nearest 10.' },
    fat: x => x < 0.5 ? { v: 0, t: '0g', rule: 'Under 0.5 g is listed as 0 g.' } : x < 5 ? { v: rh(x), t: rh(x) + 'g', rule: 'Under 5 g, round to the nearest 0.5 g.' } : { v: Math.round(x), t: Math.round(x) + 'g', rule: '5 g or more, round to the nearest 1 g.' },
    chol: x => x < 2 ? { v: 0, t: '0mg', rule: 'Under 2 mg is listed as 0 mg.' } : x <= 5 ? { v: 4.99, t: '<5mg', rule: 'From 2 to 5 mg, write "less than 5 mg" (<5mg).' } : { v: r5(x), t: r5(x) + 'mg', rule: 'Above 5 mg, round to the nearest 5 mg.' },
    na: x => x < 5 ? { v: 0, t: '0mg', rule: 'Under 5 mg is listed as 0 mg.' } : x <= 140 ? { v: r5(x), t: r5(x) + 'mg', rule: 'From 5 to 140 mg, round to the nearest 5 mg.' } : { v: r10(x), t: r10(x) + 'mg', rule: 'Above 140 mg, round to the nearest 10 mg.' },
    gram: x => x < 0.5 ? { v: 0, t: '0g', rule: 'Under 0.5 g is listed as 0 g.' } : x < 1 ? { v: 0.99, t: '<1g', rule: 'From 0.5 g up to 1 g, write "less than 1 g" (<1g).' } : { v: Math.round(x), t: Math.round(x) + 'g', rule: '1 g or more, round to the nearest 1 g.' },
    vitd: x => { const v = Math.round(x * 10) / 10; return { v, t: (v === 0 ? '0' : v.toFixed(1).replace(/\.0$/, '')) + 'mcg', rule: 'Vitamin D rounds to the nearest 0.1 mcg.' }; },
    ca: x => ({ v: r10(x), t: r10(x) + 'mg', rule: 'Calcium rounds to the nearest 10 mg.' }),
    fe: x => { const v = Math.round(x * 10) / 10; return { v, t: (v === 0 ? '0' : v.toFixed(1).replace(/\.0$/, '')) + 'mg', rule: 'Iron rounds to the nearest 0.1 mg.' }; },
    k: x => ({ v: r10(x), t: r10(x) + 'mg', rule: 'Potassium rounds to the nearest 10 mg.' })
  };
  RULES.sat = RULES.fat; RULES.trans = RULES.fat;
  RULES.carb = RULES.fiber = RULES.sugar = RULES.added = RULES.protein = RULES.gram;
  function pctMacro(declared, dv) { return Math.round(declared / dv * 100); }
  function pctMicro(actual, dv) {
    const p = actual / dv * 100;
    if (p < 2) return { v: 0, rule: 'Under 2% is listed as 0%.' };
    if (p <= 10) return { v: Math.round(p / 2) * 2, rule: 'Up to 10%, round to the nearest 2%.' };
    if (p <= 50) return { v: Math.round(p / 5) * 5, rule: 'From 10% to 50%, round to the nearest 5%.' };
    return { v: Math.round(p / 10) * 10, rule: 'Above 50%, round to the nearest 10%.' };
  }
  // per-serving label numbers
  function label(T, servings) {
    const s = Math.max(1, servings || 1);
    const x = k => (k === 'added' ? T[NUT.length] : T[NI[k]]) / s;
    const L = {};
    for (const k of ['kcal', 'fat', 'sat', 'trans', 'chol', 'na', 'carb', 'fiber', 'sugar', 'added', 'protein', 'vitd', 'ca', 'fe', 'k']) {
      const raw = Math.max(0, x(k));
      const r = RULES[k](raw);
      const row = { k, raw, v: r.v, t: r.t, rule: r.rule };
      if (DV[k] && !['vitd', 'ca', 'fe', 'k'].includes(k)) {
        const basis = (r.v === 0.99 || r.v === 4.99) ? raw : r.v;
        row.pct = pctMacro(basis, DV[k]); row.dv = DV[k]; row.pctRule = 'Divide the amount on the label by the Daily Value, then round to the nearest whole percent.';
        row.basis = basis;
      } else if (DV[k]) {
        const p = pctMicro(raw, DV[k]); row.pct = p.v; row.dv = DV[k]; row.pctRule = p.rule; row.basis = raw;
      }
      L[k] = row;
    }
    return L;
  }
  /* ---------------- nutrient content claims (simplified, per labeled serving) ---------------- */
  const CLAIMS = [
    { id: 'lowcal', name: 'Low Calorie', test: L => L.kcal.v <= 40, need: '40 Calories or fewer per serving', show: L => `${L.kcal.t} Calories` },
    { id: 'lowfat', name: 'Low Fat', test: L => L.fat.raw <= 3, need: '3 g of fat or less per serving', show: L => `${L.fat.t} fat` },
    { id: 'lowsat', name: 'Low Saturated Fat', test: L => L.sat.raw <= 1 && (L.kcal.raw ? L.sat.raw * 9 / L.kcal.raw <= 0.15 : true), need: '1 g of saturated fat or less, and no more than 15% of Calories from saturated fat', show: L => `${L.sat.t} saturated fat` },
    { id: 'lowchol', name: 'Low Cholesterol', test: L => L.chol.raw <= 20 && L.sat.raw <= 2, need: '20 mg of cholesterol or less, and 2 g of saturated fat or less', show: L => `${L.chol.t} cholesterol` },
    { id: 'lowna', name: 'Low Sodium', test: L => L.na.raw <= 140, need: '140 mg of sodium or less per serving', show: L => `${L.na.t} sodium` },
    { id: 'sugarfree', name: 'Sugar Free', test: L => L.sugar.raw < 0.5, need: 'less than 0.5 g of total sugars per serving', show: L => `${L.sugar.t} total sugars` },
    { id: 'fiber', name: 'Fiber', tier: L => L.fiber.raw >= 5.6 ? 2 : L.fiber.raw >= 2.8 ? 1 : 0, need: 'Good source: 2.8 g or more (10% DV). High fiber: 5.6 g or more (20% DV)', show: L => `${L.fiber.t} fiber` },
    { id: 'protein', name: 'Protein', tier: L => L.protein.raw >= 10 ? 2 : L.protein.raw >= 5 ? 1 : 0, need: 'Good source: 5 g or more (10% DV). High protein: 10 g or more (20% DV)', show: L => `${L.protein.t} protein` },
    { id: 'calcium', name: 'Calcium', tier: L => L.ca.raw >= 260 ? 2 : L.ca.raw >= 130 ? 1 : 0, need: 'Good source: 130 mg or more (10% DV). Excellent source: 260 mg or more (20% DV)', show: L => `${L.ca.t} calcium` },
    { id: 'iron', name: 'Iron', tier: L => L.fe.raw >= 3.6 ? 2 : L.fe.raw >= 1.8 ? 1 : 0, need: 'Good source: 1.8 mg or more (10% DV). Excellent source: 3.6 mg or more (20% DV)', show: L => `${L.fe.t} iron` },
    { id: 'potassium', name: 'Potassium', tier: L => L.k.raw >= 940 ? 2 : L.k.raw >= 470 ? 1 : 0, need: 'Good source: 470 mg or more (10% DV). Excellent source: 940 mg or more (20% DV)', show: L => `${L.k.t} potassium` },
    { id: 'vitd', name: 'Vitamin D', tier: L => L.vitd.raw >= 4 ? 2 : L.vitd.raw >= 2 ? 1 : 0, need: 'Good source: 2 mcg or more (10% DV). Excellent source: 4 mcg or more (20% DV)', show: L => `${L.vitd.t} vitamin D` }
  ];
  function claims(L) {
    return CLAIMS.map(c => {
      const tier = c.tier ? c.tier(L) : (c.test(L) ? 1 : 0);
      let title = c.name;
      if (c.tier) title = tier === 2 ? (c.id === 'fiber' ? 'High Fiber' : c.id === 'protein' ? 'High Protein' : 'Excellent Source of ' + c.name) : 'Good Source of ' + c.name;
      return { id: c.id, name: c.name, title, tier, tiered: !!c.tier, need: c.need, have: c.show(L) };
    });
  }

  function parseQty(t) {
    const s = prep(String(t || '')).trim();
    if (!s) return NaN;
    const m = new RegExp('^(' + NUMRX + ')$').exec(s);
    return m ? num(m[1]) : NaN;
  }
  const API = { parseQty, NUT, NI, DV, VOL, MASS, UNIT_LABEL, initDB, parseLine, parseRecipe, makeIngredient, matchName, search, resolveAmount, gramsOf, unitText, portionsOf, status, nutrientsFor, totals, label, claims, fmtAmt, toks, get db() { return DB; } };
  if (typeof module !== 'undefined' && module.exports) module.exports = API; else root.SB = API;
})(typeof window !== 'undefined' ? window : globalThis);
