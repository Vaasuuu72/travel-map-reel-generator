// Offline gazetteer: GeoNames towns (CC BY 4.0, via the all-the-cities package) and
// OurAirports airports with scheduled service (public domain).
// usage: node tools/build_places.mjs <all-the-cities dir> <airports.csv>
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
const [dir, csv] = process.argv.slice(2);
const cities = createRequire(import.meta.url)(dir);
const admin = JSON.parse(readFileSync(new URL('./admin1.json', import.meta.url)));
const rows = [];
for (const c of cities) {
  if (c.population < 800 && !/^PPLA?C?$/.test(c.featureCode) || /PPLX|PPLH|PPLQ|PPLW/.test(c.featureCode) || c.population < 500) continue;
  rows.push([c.name, c.country, admin[`${c.country}.${c.adminCode}`] || '', c.loc.coordinates[1], c.loc.coordinates[0], c.population, '']);
}
const parse = (l) => [...l.matchAll(/("(?:[^"]|"")*"|[^,]*)(?:,|$)/g)].map((m) => m[1].replace(/^"|"$/g, '').replace(/""/g, '"'));
const lines = readFileSync(csv, 'utf8').split('\n'), head = parse(lines[0]), ix = (k) => head.indexOf(k);
let air = 0;
for (const l of lines.slice(1)) {
  if (!l) continue; const r = parse(l);
  if (!/large|medium|small/.test(r[ix('type')]) || r[ix('scheduled_service')] !== 'yes' || !/^[A-Z]{3}$/.test(r[ix('iata_code')])) continue;
  rows.push([r[ix('name')], r[ix('iso_country')], r[ix('municipality')], +r[ix('latitude_deg')], +r[ix('longitude_deg')], r[ix('type')][0] === 'l' ? 3e5 : 2e4, r[ix('iata_code')]]); air++;
}
// Names travellers use that the gazetteer files under something else.
const near = (name, cc) => rows.filter((r) => r[0] === name && r[1] === cc).sort((a, b) => b[5] - a[5])[0];
const alias = [['Santorini', 'GR', 36.4166, 25.4324], ['Mykonos', 'GR', 37.4467, 25.3289], ['Bali', 'ID', -8.65, 115.2167], ['Goa', 'IN', 15.4909, 73.8278], ['Ladakh', 'IN', 34.1642, 77.5848], ['Spiti Valley', 'IN', 32.2276, 78.071], ['Coorg', 'IN', 12.4208, 75.7397], ['Andaman Islands', 'IN', 11.6234, 92.7265], ['Rishikesh', 'IN', 30.1087, 78.2932], ['Kashmir', 'IN', 34.0837, 74.7973], ['Phi Phi Islands', 'TH', 7.7407, 98.7784], ['Phuket', 'TH', 7.8906, 98.3981], ['Koh Samui', 'TH', 9.5357, 100.0629], ['Gili Trawangan', 'ID', -8.3517, 116.0389], ['Lombok', 'ID', -8.5833, 116.1167], ['Boracay', 'PH', 11.9674, 121.9248], ['Capri', 'IT', 40.5507, 14.2426], ['Amalfi Coast', 'IT', 40.634, 14.6027], ['Machu Picchu', 'PE', -13.1631, -72.545], ['Petra', 'JO', 30.3285, 35.4444], ['Uluru', 'AU', -25.3444, 131.0369], ['Everest Base Camp', 'NP', 28.0043, 86.8557], ['Grand Canyon', 'US', 36.0544, -112.1401], ['Zermatt', 'CH', 46.0207, 7.7491], ['Bora Bora', 'PF', -16.5004, -151.7415], ['Zanzibar', 'TZ', -6.1659, 39.2026], ['Pangong Tso', 'IN', 33.7595, 78.6674], ['Rann of Kutch', 'IN', 23.8337, 69.6669], ['Hampi', 'IN', 15.335, 76.46]];
for (const [n, cc, la, lo] of alias) { const e = near(n, cc); if (e) { e[5] = Math.max(e[5], 6e5); e[3] = la; e[4] = lo; } else rows.push([n, cc, '', la, lo, 6e5, '']); }
// English and older names: [what people type, gazetteer name, country]
for (const [n, g, cc] of [['Geneva', 'Genève', 'CH'], ['Cologne', 'Köln', 'DE'], ['Gothenburg', 'Göteborg', 'SE'], ['Bangalore', 'Bengaluru', 'IN'], ['Bombay', 'Mumbai', 'IN'], ['Calcutta', 'Kolkata', 'IN'], ['Madras', 'Chennai', 'IN'], ['Trivandrum', 'Thiruvananthapuram', 'IN'], ['Vizag', 'Visakhapatnam', 'IN'], ['Benares', 'Varanasi', 'IN'], ['Saigon', 'Ho Chi Minh City', 'VN'], ['Kiev', 'Kyiv', 'UA'], ['Marrakech', 'Marrakesh', 'MA'], ['Bruges', 'Brugge', 'BE'], ['Ghent', 'Gent', 'BE'], ['NYC', 'New York City', 'US'], ['Alleppey', 'Alappuzha', 'IN'], ['Lonavala', 'Lonavla', 'IN'], ['Seville', 'Seville', 'ES'], ['Queenstown', 'Queenstown', 'NZ'], ['Interlaken', 'Interlaken', 'CH'], ['Mysuru', 'Mysore', 'IN'], ['Gurugram', 'Gurgaon', 'IN'], ['Pondicherry', 'Puducherry', 'IN'], ['Rangoon', 'Yangon', 'MM']]) {
  const e = near(g, cc) ?? rows.filter((r) => r[1] === cc && r[0].startsWith(g) && !r[6]).sort((a, b) => b[5] - a[5])[0]; if (!e) { console.warn('no entry for', g, cc); continue; }
  if (n === g) e[5] = Math.max(e[5], 6e5); else rows.push([n, cc, e[2], e[3], e[4], Math.max(e[5], 6e5), '']);
}
for (const [n, cc, ad, la, lo] of [['Kochi', 'IN', 'Kerala', 9.9399, 76.2602], ['Darjeeling', 'IN', 'West Bengal', 27.0417, 88.2631], ['Gulmarg', 'IN', 'Jammu and Kashmir', 34.0484, 74.3805], ['Pahalgam', 'IN', 'Jammu and Kashmir', 34.0161, 75.3150], ['Dharamshala', 'IN', 'Himachal Pradesh', 32.2190, 76.3234], ['Agatti Island', 'IN', 'Lakshadweep', 10.8536, 72.1911], ['Lakshadweep', 'IN', '', 10.5667, 72.6417], ['Maldives', 'MV', '', 4.1755, 73.5093], ['Jim Corbett National Park', 'IN', 'Uttarakhand', 29.5300, 78.7747], ['Ranthambore', 'IN', 'Rajasthan', 26.0173, 76.5026], ['Kasol', 'IN', 'Himachal Pradesh', 32.0100, 77.3150], ['Auli', 'IN', 'Uttarakhand', 30.5286, 79.5670], ['Banff', 'CA', 'Alberta', 51.1784, -115.5708], ['Yosemite', 'US', 'California', 37.7456, -119.5936], ['Cinque Terre', 'IT', 'Liguria', 44.1461, 9.6439], ['Serengeti', 'TZ', '', -2.3333, 34.8333], ['Masai Mara', 'KE', '', -1.4900, 35.1439], ['Kruger National Park', 'ZA', '', -23.9884, 31.5547], ['Angkor Wat', 'KH', 'Siem Reap', 13.4125, 103.8670]]) rows.push([n, cc, ad, la, lo, 5e5, '']);
rows.push(['Manali', 'IN', 'Himachal Pradesh', 32.2432, 77.1892, 6e5, '']);
rows.sort((a, b) => b[5] - a[5]);
const cc = [...new Set(rows.map((r) => r[1]))], ad = [...new Set(rows.map((r) => r[2]))];
const col = { cc, ad, n: rows.map((r) => r[0]).join('\n'), c: rows.map((r) => cc.indexOf(r[1])), a: rows.map((r) => ad.indexOf(r[2])), la: rows.map((r) => Math.round(r[3] * 1e3)), lo: rows.map((r) => Math.round(r[4] * 1e3)), p: rows.map((r) => Math.round(Math.log10(Math.max(r[5], 1)) * 10)), i: Object.fromEntries(rows.flatMap((r, k) => (r[6] ? [[k, r[6]]] : []))) };
writeFileSync(new URL('../public/places.json', import.meta.url), JSON.stringify(col));
console.log(rows.length, 'places,', air, 'airports');
