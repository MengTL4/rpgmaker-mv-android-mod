// Build-time only. Keep all six 5.2.5 damage loops and their arithmetic in place.
// The original inner loops fetch and split the same notes at every line even
// with no matching race modifier. Limit the snapshots to a single hit.
'use strict';
const fs = require('node:fs');

function patchRace(source, baseline = false) {
    const head = 'var RaceHarmRE = 0;';
    const marked = head + ' var pa525SubjectLines, pa525TargetLines;';
    if (source.split(head).length !== 2 || !source.includes('Star.EnemyRace.GetAction = this;')) {
        throw Error('Unexpected Star_EnemyRace damage handler');
    }
    const edits = [[head, marked, 1]];
    for (const [who, lines] of [['this.subject()', 'pa525SubjectLines'], ['target', 'pa525TargetLines']]) {
        const call = who + '.notetags()';
        edits.push(['for(var a = 0;a<' + call + '.length;a++){',
            'if (!match) continue; if (!' + lines + ') ' + lines + ' = ' + call +
            '; for(var a = 0;a<' + lines + '.length;a++){', 3]);
        edits.push([call + '[a]', lines + '[a]', 6]);
    }
    const patched = source.includes(marked);
    for (const [before, after, n] of edits) {
        const from = patched ? after : before;
        if (source.split(from).length !== n + 1) throw Error('Unexpected race loop: ' + from);
        if (patched === baseline) source = source.replaceAll(from, baseline ? before : after);
    }
    return source;
}

module.exports = patchRace;
if (require.main === module) {
    const file = process.argv[2];
    const result = patchRace(fs.readFileSync(file === '-' ? 0 : file, 'utf8'), process.argv.includes('--baseline'));
    if (file === '-') process.stdout.write(result);
    else fs.writeFileSync(file, result);
}
