// TEST-ONLY preload (node --require <this file>): simulates ANOTHER PROCESS
// creating a file in the gap between a script's "does it exist?" check and
// its write — the race that only exclusive creation (flag 'wx') can stop.
//
// Works the same on Linux, macOS and Windows: no symbolic links, no special
// privileges, no Developer Mode. Plain CommonJS loaded with --require, which
// every supported Node version accepts (no --import needed).
// It wraps fs.writeFileSync; just before the script's FIRST write (i.e. after
// all its existence checks), it creates RACE_FILE with the content
// RACE_CONTENT using the ORIGINAL writeFileSync. The script's own writes then
// run unchanged, with whatever flags the script passes.
//
// It never runs outside the tests: nothing in scripts/ refers to it.
'use strict'
const fs = require('node:fs')
const { syncBuiltinESMExports } = require('node:module')

const raceFile = process.env.RACE_FILE
if (raceFile) {
  const original = fs.writeFileSync
  let raced = false
  fs.writeFileSync = function (file, data, options) {
    if (!raced) {
      raced = true
      original.call(fs, raceFile, process.env.RACE_CONTENT ?? 'criado por outro processo')
    }
    return original.call(this, file, data, options)
  }
  // Make `import { writeFileSync } from 'node:fs'` in the ESM script see the wrapper.
  syncBuiltinESMExports()
}
