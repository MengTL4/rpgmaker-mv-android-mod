/* 5.2.5 资源处理。保留原图色相公式、像素透明度及存档的 LZString 16 位字流格式。 */
(function (w) {
    'use strict';
    if (w.PA525Resources) return;
    const report = w.PA525Resources = { save: false, hue: false, residual: false };

    // 仅处理 pako 之后的长 Base64 字符串。用 (前缀编号, 下一个字符) 代替字符串拼接。
    // 每个字按高字节在前输出，码字本身按低位在前输出。结束标记之后补齐到下个字。
    function encodeSave(text) {
        const single = new Uint32Array(128);
        const pending = new Uint8Array(128);
        const pairs = new Map();
        let next = 3, width = 2, remaining = 2;
        const chunks = [], bytes = new Uint8Array(16384);
        let word = 0, used = 0, pos = 0;
        function emit(value, count) {
            for (let i = 0; i < count; i++) {
                word = (word << 1) | (value & 1);
                value >>>= 1;
                if (++used === 16) {
                    bytes[pos++] = word >>> 8;
                    bytes[pos++] = word;
                    if (pos === bytes.length) {
                        chunks.push(String.fromCharCode.apply(null, bytes));
                        pos = 0;
                    }
                    used = word = 0;
                }
            }
        }
        function advance() {
            if (--remaining === 0) remaining = 1 << width++;
        }
        function flush(code, literal) {
            if (pending[literal] && single[literal] === code) {
                emit(0, width);
                emit(literal, 8);
                pending[literal] = 0;
                advance();
            } else emit(code, width);
            advance();
        }
        let prefix = 0, first = 0;
        for (let i = 0; i < text.length; i++) {
            const c = text.charCodeAt(i);
            if (!single[c]) {
                single[c] = next++;
                pending[c] = 1;
            }
            if (prefix) {
                const key = prefix * 128 + c;
                const pair = pairs.get(key);
                if (pair) {
                    prefix = pair;
                    continue;
                }
                flush(prefix, first);
                pairs.set(key, next++);
            }
            prefix = single[c];
            first = c;
        }
        if (prefix) flush(prefix, first);
        emit(2, width);
        emit(0, 16 - used);
        chunks.push(String.fromCharCode.apply(null, bytes.subarray(0, pos)));
        return btoa(chunks.join(''));
    }

    // 字典条目等于上次输出加上本次输出的首字节，二者在结果中相邻。
    // 保存区间而不创建几十万个短字符串。非单字节、异常或超出限额均交回原解码器。
    const reverseByte = Uint8Array.from({length:256}, (_,n)=>{
        let r=0;
        for(let i=0;i<8;i++){r=(r<<1)|(n&1);n>>>=1}
        return r;
    });
    function decodeSave(text) {
        const binary = atob(text);
        if (binary.length % 2) return null;
        // In the large equipment fixture there are more than 2^20 codes.
        // For an ASCII stream only the first 128 literals cost an extra
        // dictionary entry. After 2^16 codes every code takes >= 16 bits.
        const limit = Math.min(Math.max(1024, Math.min(binary.length,
            (binary.length >>> 1) + 65794)), 3145728);
        const start = new Uint32Array(limit), length = new Uint32Array(limit);
        const output = new Uint8Array(Math.min(Math.max(text.length * 2, 4096), 8388608));
        let cursor = 0, available = 0, buffer = 0;
        function read(count) {
            while (available < count) {
                if(cursor===binary.length)throw Error('Incomplete LZ stream');
                buffer |= reverseByte[binary.charCodeAt(cursor++)] << available;
                available+=8;
            }
            const code=buffer & ((1<<count)-1);
            buffer >>>= count;
            available-=count;
            return code;
        }
        if (read(2) !== 0) return null;
        output[0] = read(8);
        if(output[0]>127)return null;
        length[3] = 1;
        let used = 1, previous = 0, next = 4, width = 3;
        while (next + 1 < limit && used < output.length) {
            const code = read(width);
            if (code === 2) {
                if(w.TextDecoder)return new TextDecoder().decode(output.subarray(0,used));
                const chunks = [];
                for (let i = 0; i < used; i += 16384) {
                    chunks.push(String.fromCharCode.apply(null, output.subarray(i, Math.min(i + 16384, used))));
                }
                return chunks.join('');
            }
            const here = used;
            if (code === 0) {
                start[next] = used;
                length[next++] = 1;
                const literal=read(8);
                if(literal>127)return null;
                output[used++] = literal;
            } else {
                if (code === 1 || code > next) return null;
                const from = code === next ? previous : start[code];
                const n = code === next ? here - previous + 1 : length[code];
                if (!n || used + n > output.length) return null;
                // 允许新条目引用刚写入的第一个字节。
                for (let i = 0; i < n; i++) output[used++] = output[from + i];
            }
            start[next] = previous;
            length[next++] = here - previous + 1;
            previous = here;
            if (next >= 1 << width) width++;
        }
        return null;
    }

    function installSave() {
        const lz = w.LZString;
        if (!lz || !String(lz.compressToBase64).includes('LZString.compress(') ||
            !String(lz.decompressFromBase64).includes('LZString.decompress(')) return;
        const encode = lz.compressToBase64, decode = lz.decompressFromBase64;
        const check = 'eAH0mJ9C+0r1/Dd0'.repeat(64);
        if (encode(check) !== encodeSave(check) || decodeSave(encode(check)) !== check) return;
        lz.compressToBase64 = function (text) {
            if (typeof text !== 'string' || text.length < 65536 || text.length > 4194304 ||
                !/^[A-Za-z0-9+/]+={0,2}$/.test(text)) return encode.apply(this, arguments);
            return encodeSave(text);
        };
        lz.decompressFromBase64 = function (text) {
            if (typeof text !== 'string' || text.length < 65536 || text.length > 8388608 ||
                text.length % 4) return decode.apply(this, arguments);
            try {
                const value = decodeSave(text);
                if (value !== null) return value;
            } catch (_) { /* 使用原实现处理其他输入。 */ }
            return decode.apply(this, arguments);
        };
        report.save = true;
    }

    // 让引擎对同一 RGB 只换色一次。限制调色板大小，颜色过多时退回原函数。
    // 所有临时引用只在一次同步换色中有效，不持有图片、场景或 WebGL 纹理。
    function installHue() {
        if (new Uint8Array(new Uint32Array([1]).buffer)[0] !== 1) return;
        const rotate = Bitmap.prototype.rotateHue;
        if (!String(rotate).includes('rgbToHsl') || !String(rotate).includes('putImageData')) return;
        Bitmap.prototype.rotateHue = function (offset) {
            const size = this.width * this.height;
            if (!offset || size < 65536 || size > 8388608) return rotate.apply(this, arguments);
            const ctx = this._context;
            const img = ctx.getImageData(0, 0, this.width, this.height);
            const pixels = new Uint32Array(img.data.buffer, img.data.byteOffset, size);
            // 用有界索引表处理高分辨率动画。探测过长时回退，避免特殊调色板拖慢一帧。
            const slots = new Uint32Array(131072), palette = new Uint32Array(65536);
            let count = 0;
            function locate(rgb) {
                let slot = (rgb ^ (rgb >>> 13)) & 131071;
                const start = slot;
                while (slots[slot] && palette[slots[slot] - 1] !== rgb) {
                    slot = (slot + 1) & 131071;
                    if (((slot - start) & 131071) >= 64) return -1;
                }
                return slot;
            }
            for (let i = 0; i < size; i++) {
                const rgb = pixels[i] & 0xffffff;
                const slot = locate(rgb);
                if (slot < 0 || count === palette.length) {
                    for (let j = 0; j < i; j++) {
                        pixels[j] = (pixels[j] & 0xff000000) | palette[pixels[j] & 0xffff];
                    }
                    rotate.call({width: size, height: 1,
                        _context: { getImageData: () => img, putImageData() {} }, _setDirty() {}}, offset);
                    ctx.putImageData(img, 0, 0);
                    this._setDirty();
                    return;
                }
                if (!slots[slot]) {
                    palette[count] = rgb;
                    slots[slot] = ++count;
                }
                pixels[i] = (pixels[i] & 0xff000000) | (slots[slot] - 1);
            }
            const table = palette.slice(0, count);
            const data = new Uint8ClampedArray(table.buffer);
            rotate.call({
                width: table.length, height: 1,
                _context: { getImageData: () => ({ data }), putImageData() {} },
                _setDirty() {}
            }, offset);
            for (let i = 0; i < size; i++) {
                const p = pixels[i];
                pixels[i] = (p & 0xff000000) | table[p & 0xffff];
            }
            ctx.putImageData(img, 0, 0);
            this._setDirty();
        };
        report.hue = true;
    }

    // SAN_canying 的残影类在闭包中。首个残影生成后，只为这个类复用同一着色器的解析结果。
    // 每个精灵仍有独立的 uniform 值、矩阵和 glShaders，不保留样本精灵或上下文。
    function installResidual() {
        const p = Sprite_Actor.prototype, create = p.createResidualSprite;
        if (!String(create).includes('new Sprite_Residual()') || PIXI.VERSION !== '4.5.4') return;
        p.createResidualSprite = function () {
            const result = create.apply(this, arguments);
            const sprite = this.parent.children[this.parent.getChildIndex(this) - 1];
            if (!sprite || !sprite._colorFilter || sprite.constructor.name !== 'Sprite_Residual') return result;
            p.createResidualSprite = create;
            const type = Object.getPrototypeOf(sprite), filter = sprite._colorFilter;
            if (!String(type._createColorFilter).includes('new ColorFilter()') ||
                !String(filter.initialize).includes('PIXI.Filter.call(this, null, this._fragmentSrc())')) return result;
            prepareFilter(type, Object.getPrototypeOf(filter), filter.fragmentSrc, filter.uniformData);
            return result;
        };
    }

    function prepareFilter(type, proto, source, blueprint) {
        if (!blueprint) return;
        const keys = Object.keys(blueprint);
        if (keys.slice().sort().join() !== 'blendColor,brightness,colorTone,filterMatrix,hue') return;
        for (const k of keys) {
            const entry = blueprint[k];
            if (!entry || (typeof entry.value !== 'number' &&
                !(entry.value && typeof entry.value.slice === 'function'))) return;
        }
        const original = type._createColorFilter;
        type._createColorFilter = function () {
            const effect = Object.create(proto);
            if (effect._fragmentSrc() !== source) return original.call(this);
            const data = {};
            for (const k of keys) {
                const entry = blueprint[k], v = entry.value;
                data[k] = { name: entry.name, type: entry.type, value: typeof v === 'number' ? v : v.slice() };
            }
            PIXI.Filter.call(effect, null, source, data);
            effect.uniforms.hue = 0;
            effect.uniforms.colorTone = [0, 0, 0, 0];
            effect.uniforms.blendColor = [0, 0, 0, 0];
            effect.uniforms.brightness = 255;
            this._colorFilter = effect;
            if (!this._filters) this._filters = [];
            this._filters.push(effect);
        };
        report.residual = true;
        if (w.PA525Frames && w.PA525Frames.installTrail) w.PA525Frames.installTrail(type);
    }

    // Single-use, local worker. Only the LZ decoder, lookup table and the
    // selected compressed string go in. No game objects or storage bridge.
    async function unpack(event){
        try{
            self.reverseByte=event.data.table;
            const base=decodeSave(event.data.data);
            if(!base)throw Error();
            const bin=atob(base),bytes=new Uint8Array(bin.length);
            for(let i=0;i<bin.length;i++)bytes[i]=bin.charCodeAt(i);
            const reader=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
            const decoder=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true});
            let total=0;
            const parts=[];
            for(;;){
                const {done,value}=await reader.read();
                if(done)break;
                if((total+=value.length)>41943040)throw Error();
                parts.push(decoder.decode(value,{stream:true}));
            }
            parts.push(decoder.decode());
            self.postMessage(parts.join(''));
        }catch(_){self.postMessage(null)}
    }
    function background(data){
        const source='"use strict";const w=self;'+String(decodeSave)+';self.onmessage='+String(unpack);
        const url=URL.createObjectURL(new Blob([source],{type:'text/javascript'}));
        let worker;
        try{
            worker=new Worker(url);
            worker.postMessage({data,table:reverseByte});
            return worker;
        }catch(e){worker?.terminate();throw e}
        finally{URL.revokeObjectURL(url)}
    }
    function installInflate(){
        const sm=w.StorageManager, p=w.pako, load=sm?.loadFromWebStorage, inflate=p?.inflate;
        if(!w.TextDecoder || !inflate || !String(load).includes('pako.inflate(zip, { to: "string" })') ||
            !String(load).includes('Star.ReadFile('))return;
        const decoder=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true});
        // Only the positive-slot arm of Star_SaveReWrite. Recheck the
        // file itself on every confirmation, even after a warm preview.
        const simple=String(load).replace(/\/\/[^\n]*/g,'').replace(/\s/g,'');
        const stock=simple.startsWith('function(savefileId){varkey=this.webStorageKey(savefileId);'+
            'if(Star.JudgeFile("save/"+key+".rpgsave")){if(!savefileId&&!!window.GlobalInfoOK){'+
            'returnwindow.GlobalInfoOK;}elseif(!savefileId){') &&
            simple.endsWith('}else{vardata=Star.ReadFile("save/"+key+".rpgsave")if(!data)return"";'+
                'varzip=atob(LZString.decompressFromBase64(data));returnpako.inflate(zip,{to:"string"});}};}');
        let slot=0;
        report.inflated=0;
        sm.loadFromWebStorage=function(id){
            const prev=slot;
            slot=id;
            try{
                const hold=stock && this===sm && id>0 && w.PA525Save?.reading?.(id);
                if(!hold)return load.apply(this,arguments);
                const path="save/"+this.webStorageKey(id)+".rpgsave";
                if(!Star.JudgeFile(path))return;
                const data=Star.ReadFile(path);
                if(!data)return "";
                if(hold.text && typeof data==='string' && data===hold.packed){
                    hold.verified=true;
                    report.reused=(report.reused||0)+1;
                    return hold.text;
                }
                if(hold.capture && hold.async && typeof data==='string' && data.length>=524288 &&
                   data.length<=12582912 && w.Worker && w.DecompressionStream){
                    try{
                        hold.worker=background(data);
                        hold.packed=data;
                        return '';
                    }catch(_){/* This WebView may disallow blob workers. */}
                }
                const zip=atob(LZString.decompressFromBase64(data));
                const text=p.inflate(zip,{to:'string'});
                if(hold.capture && typeof data==='string' && data.length<=12*1024*1024)
                    hold.packed=data;
                return text;
            }
            finally{slot=prev}
        };
        p.inflate=function(input,options){
            if(slot>0 && typeof input==='string' && input.length>=65536 && options?.to==='string' &&
               Object.keys(options).length===1 && arguments.length===2){
                try{
                    const data=inflate.call(this,input,{chunkSize:131072});
                    const text=decoder.decode(data);
                    report.inflated++;
                    return text;
                }catch(_){/* Keep pako's own handling of legacy text and errors. */}
            }
            return inflate.apply(this,arguments);
        };
    }
    installSave();
    installHue();
    if (SceneManager._scene){installInflate();installResidual()}
    else {
        const run = SceneManager.run;
        SceneManager.run = function () {
            installResidual();
            installInflate();
            return run.apply(this, arguments);
        };
    }
})(window);
