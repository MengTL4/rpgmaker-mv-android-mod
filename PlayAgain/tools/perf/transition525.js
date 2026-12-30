// CDP profiling only. Reload the in-memory test after the run.
function transition525() {
    const trace = window.__trace525 = {samples: [], start:performance.now()};
    const install = (label, obj, keys, min = 3) => {
        for (const k of keys.split(' ')) {
            const old = obj?.[k];
            if (typeof old !== 'function') continue;
            obj[k] = function () {
                const t = performance.now();
                try { return old.apply(this, arguments); }
                finally {
                    const ms = performance.now()-t;
                    if (ms >= min) trace.samples.push([Math.round(t-trace.start), +ms.toFixed(2),
                        label+'.'+k, SceneManager._scene?.constructor.name, BattleManager._phase]);
                }
            };
        }
    };
    install('sm',SceneManager,'changeScene push pop goto onSceneStart snapForBackground terminate',1);
    // Leave the MOD's speed wrapper intact during its startup hook retries.
    install('sm',SceneManager,'updateScene renderScene',15);
    install('battle',BattleManager,'setup endBattle processVictory gainRewards updateBattleEnd');
    install('storage',StorageManager,'save load saveToLocalFile');
    install('data',DataManager,'saveGame saveGameWithoutRescue makeSaveContents loadMapData');
    install('image',ImageManager,'clear isReady releaseReservation');
    install('core',Graphics,'render',10);
    install('bitmap',Bitmap,'snap',0);
    install('bitmap',Bitmap.prototype,'blur rotateHue _onLoad',3);
    install('map',Scene_Map.prototype,'create start stop terminate onMapLoaded createDisplayObjects createSpriteset createAllWindows createWindowLayer launchBattle snapForBattleBackground',1);
    install('fight',Scene_Battle.prototype,'create start stop terminate createDisplayObjects createSpriteset createAllWindows createWindowLayer',1);
    install('party',Game_Party.prototype,'onBattleEnd onBattleStart');
    install('actor',Game_Actor.prototype,'onBattleEnd onBattleStart refresh');
    install('mapSprites',Spriteset_Map.prototype,'initialize createLowerLayer createCharacters createTilemap createUpperLayer loadTileset',1);
    install('fightSprites',Spriteset_Battle.prototype,'initialize createLowerLayer createBattleback createEnemies createActors createUpperLayer',1);
    install('textures',Graphics._renderer.textureManager,'updateTexture destroyTexture');
    install('textureGC',Graphics._renderer.textureGC,'run',1);
    return true;
}
