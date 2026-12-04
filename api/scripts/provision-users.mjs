// Creates (or completes) the SharePoint list "Потребители" with the app's own credentials,
// and writes SP_USERS_LIST_ID into local.settings.json. Safe to re-run.
//   node scripts/provision-users.mjs
import { readFileSync, writeFileSync } from 'node:fs';

const settingsUrl = new URL('../local.settings.json', import.meta.url);
const settings = JSON.parse(readFileSync(settingsUrl, 'utf8'));
for (const [k, v] of Object.entries(settings.Values)) if (process.env[k] === undefined) process.env[k] = v;

const { graph } = await import('../src/lib/graph.js');
const spec = JSON.parse(readFileSync(new URL('../../provisioning/schema.json', import.meta.url), 'utf8')).usersList;
const site = process.env.SP_SITE_ID;

function columnDef(c) {
  const def = { name: c.name, displayName: c.displayName };
  if (c.indexed) def.indexed = true;
  if (c.type === 'text') def.text = { allowMultipleLines: false, maxLength: 255 };
  if (c.type === 'number') def.number = { decimalPlaces: 'none' };
  if (c.type === 'boolean') def.boolean = {};
  if (c.type === 'choice') def.choice = { allowTextEntry: false, displayAs: 'dropDownMenu', choices: c.choices };
  return def;
}

const lists = (await graph('GET', `/sites/${site}/lists?$select=id,name,displayName`)).value;
let list = lists.find((l) => l.name === spec.name);
if (!list) {
  console.log('Creating list Users...');
  list = await graph('POST', `/sites/${site}/lists`, {
    json: { displayName: spec.name, description: spec.description, list: { template: 'genericList' }, columns: spec.columns.map(columnDef) },
  });
} else {
  const have = (await graph('GET', `/sites/${site}/lists/${list.id}/columns?$select=name`)).value.map((c) => c.name);
  for (const c of spec.columns.filter((c) => !have.includes(c.name))) {
    console.log(`Adding column ${c.name}`);
    await graph('POST', `/sites/${site}/lists/${list.id}/columns`, { json: columnDef(c) });
  }
}

// Bulgarian display name, Title column renamed and indexed (it holds the unique login key).
await graph('PATCH', `/sites/${site}/lists/${list.id}`, { json: { displayName: spec.displayName } });
const title = (await graph('GET', `/sites/${site}/lists/${list.id}/columns?$select=id,name`)).value.find((c) => c.name === 'Title');
await graph('PATCH', `/sites/${site}/lists/${list.id}/columns/${title.id}`, { json: { displayName: spec.titleDisplayName, indexed: true } });

settings.Values.SP_USERS_LIST_ID = list.id;
writeFileSync(settingsUrl, JSON.stringify(settings, null, 2) + '\n');
console.log(`List "${spec.displayName}" ready: ${list.id}`);
