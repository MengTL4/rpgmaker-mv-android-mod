// -*- mode: js -*-
/* 构建期补丁：把 RecipeCrafting（hc.js）的配方加载从"壳注入的 wasm 解密"改成"读明文 data/Recipes.txt"。
 *
 * 背景：原版把配方表加密放在 assets/www/qingyi/<sha256(路径)>，由壳内 X5WebView$1 拦截请求后
 * 注入 wasm 胶水（window.digest_path / decrypt_ciphertext），插件再调壳侧宿主函数 decryptGameData
 * 解密。重打包走明文布局后：
 *   - qingyi/ 已被 decrypt.js 解到 data/Recipes.txt 并删除 → 原路径 404；
 *   - decryptGameData 只由壳的 shouldInterceptRequest 特判注入，明文布局下不存在。
 * hc.js 的 onload 是 async function，两处失败都被吞掉（无 onerror 回调），$gameRecipes 恒为 null；
 * 于是 Window_RecipeList.resetRecipes() 里 $gameRecipes.length 抛 TypeError，玩家点菜单「制作」
 * 直接进入 "Game has encountered a bug" 画面（SceneManager 停摆）。
 *
 * 本补丁做三处最小改动（锚点全部硬校验，命中不到即中止构建，避免静默失效）：
 *   1. url 改为明文 data/Recipes.txt，删除 decryptGameData 调用；
 *   2. HTTP 异常状态兜底 createRecipes(null)（$gameRecipes 退化为 [0]，窗口不再崩）；
 *   3. 网络错误（file:// 下 404 走 onerror）同样兜底。
 *
 * 用法: node recipes.js <hc.js 路径>
 */
const fs = require('fs');

const file = process.argv[2];
if (!file) { console.error('用法: node recipes.js <hc.js 路径>'); process.exit(1); }

let src;
try { src = fs.readFileSync(file, 'utf8'); }
catch (e) { console.error('错误: 读不到 ' + file + ' — ' + e.message); process.exit(1); }

const DIGEST = '6eab63f1deffb62afeab6f02efdaa9ba6fe87f6f29869457fbabd78a9e914436';
const done = [];

// 已打过补丁（增量/重跑）：直接跳过
if (src.indexOf('var url = "data/Recipes.txt";') >= 0) {
    console.log('      配方补丁已存在，跳过');
    process.exit(0);
}

function sub(label, re, to) {
    if (!re.test(src)) { console.error('错误: 配方补丁锚点未命中 -> ' + label); process.exit(1); }
    src = src.replace(re, to);
    done.push(label);
}

// 1. 密文路径 -> 明文路径
sub('读取加密配方 → 读取 data/Recipes.txt',
    new RegExp('var url = "qingyi/' + DIGEST + '";'),
    'var url = "data/Recipes.txt";');

// 2. 删掉那次 wasm 解密调用（明文不需要解密）
sub('删除 decryptGameData 调用',
    new RegExp('[ \\t]*json = await decryptGameData\\("' + DIGEST + '", json\\);\\r?\\n'),
    '');

// 3. HTTP 异常兜底：createRecipes(null) 会把 $gameRecipes 置为 [0] 而不是留在 null
sub('HTTP 异常状态兜底',
    /if\(xml\.status < 400\) \{/,
    'if(xml.status >= 400) { DataManager.createRecipes(null); return; }\n\t\t\tif(xml.status < 400) {');

// 4. 网络错误兜底（file:// 下 404/被拦截走 onerror，原版没有这个回调）
sub('网络错误兜底',
    /xml\.open\("GET",url,true\);/,
    'xml.onerror = function() { DataManager.createRecipes(null); };\n\t\txml.open("GET",url,true);');

fs.writeFileSync(file, src);
console.log('      配方补丁已应用: ' + done.length + ' 处 (' + done.join(' / ') + ')');
