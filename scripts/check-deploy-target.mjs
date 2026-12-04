#!/usr/bin/env node
// Hosting predeploy check (firebase.json): refuses to publish dist/ to a
// Firebase project other than the one the build was made for. Stops a
// rehearsal build (talkscapensaio) from ever going to production, and the
// other way round. firebase-tools sets GCLOUD_PROJECT for predeploy hooks.
import { readFileSync, existsSync } from 'node:fs'

const target = process.env.GCLOUD_PROJECT
const file = 'dist/deploy-target.json'
if (!existsSync(file)) { console.error(`Recusado: ${file} não existe. Rode o build antes (npm run build ou npm run build:ensaio).`); process.exit(1) }
const { projectId: built, emulators } = JSON.parse(readFileSync(file, 'utf8'))
if (emulators) { console.error('Recusado: dist/ foi gerado para os emuladores locais (VITE_USE_EMULATORS=true). Rode o build normal.'); process.exit(1) }
if (!target) { console.error('Recusado: não sei para qual projeto o deploy vai (GCLOUD_PROJECT vazio).'); process.exit(1) }
if (built !== target) {
  console.error(`Recusado: dist/ foi gerado para o projeto "${built}", mas o deploy vai para "${target}".`)
  console.error(target === 'talkscape-by-renata' ? 'Para produção, rode: npm run build' : `Para ${target}, rode o build desse projeto (ex.: npm run build:ensaio).`)
  process.exit(1)
}
console.log(`OK: dist/ foi gerado para ${built}.`)
