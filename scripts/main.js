import {world, system, BlockPermutation} from "@minecraft/server";

console.warn("Vein Miner script loaded!");
const CONFIG = {
    // 可连锁的方块列表
    targetBlocks: ["minecraft:birch_log", "minecraft:oak_log", "minecraft:jungle_log", "minecraft:acacia_log", "minecraft:dark_oak_log", "minecraft:coal_ore", "minecraft:iron_ore", "minecraft:copper_ore", "minecraft:gold_ore", "minecraft:redstone_ore", "minecraft:lapis_ore", "minecraft:diamond_ore", "minecraft:emerald_ore", "minecraft:nether_quartz_ore", "minecraft:nether_gold_ore", "minecraft:ancient_debris"], // 最大连锁数量（防止性能问题）
    maxBlocks: 64, // 是否需要潜行触发（设为 true 则必须潜行才连锁）
    requireSneak: true, // 工具黑名单（如剑不能连锁）
    disallowedTools: ["minecraft:wooden_sword", "minecraft:stone_sword" /* 等 */]
};
console.warn("[DEBUG] 准备订阅 playerBreakBlock 事件");
world.afterEvents.playerBreakBlock.subscribe((event) => {
    console.log("playerBreakBlock!");
    const {block, player} = event;
    console.warn(`[DEBUG] 破坏方块: ${block.typeId}, 潜行: ${player.isSneaking}`);

    // 可选：检查潜行状态
    if (CONFIG.requireSneak && !player.isSneaking) return;

    // 获取玩家主手物品
    const equipment = player.getComponent("inventory").container;
    const selectedSlot = player.selectedSlotIndex;
    const item = equipment.getItem(selectedSlot);
    console.warn(`[DEBUG] 手持物品: ${item ? item.typeId : '空手'}`);

    // 如果玩家手持不合适的工具，退出
    if (item && CONFIG.disallowedTools.includes(item.typeId)) {
        console.warn(`手持工具不合适，不连锁`);
        return
    }


    // 获取方块类型
    const blockType = event.brokenBlockPermutation.type.id;
    console.log(`方块类型：${blockType}`);
    if (!CONFIG.targetBlocks.includes(blockType)) {
        console.warn(`[DEBUG] 方块类型不合适，不连锁`);
        return
    }
    // 检查潜行条件
    if (CONFIG.requireSneak && !player.isSneaking) {
        console.warn(`[DEBUG] 未潜行，不连锁`);
        return;
    }
    // 检查工具黑名单
    if (item && CONFIG.disallowedTools.includes(item.typeId)) {
        console.warn(`[DEBUG] 工具在黑名单中: ${item.typeId}`);
        return;
    }
    // 检查方块是否在目标列表中
    if (!CONFIG.targetBlocks.includes(block.typeId)) {
        console.warn(`[DEBUG] 方块不在目标列表中: ${block.typeId}`);
        return;
    }

    console.warn(`[DEBUG] 满足所有条件，开始连锁！`);
    // 开始连锁采集
    startVeinMining(block, blockType, player, item, selectedSlot);
});

function startVeinMining(originBlock, blockType, player, toolItem, slot) {
    const dimension = originBlock.dimension;
    const visited = new Set();  // 记录已处理的方块位置
    const queue = [originBlock.location];  // BFS 队列
    visited.add(`${originBlock.location.x},${originBlock.location.y},${originBlock.location.z}`);

    // 如果玩家没有工具，则无法计算耐久消耗，但我们仍允许连锁（但不会减耐久）
    // 工具耐久处理：如果工具存在且有耐久组件，后续会减少
    let toolDurability = null;
    if (toolItem) {
        const durabilityComp = toolItem.getComponent("durability");
        if (durabilityComp) {
            toolDurability = durabilityComp;
        }
    }

    // 使用 system.run 逐步处理，避免单帧卡死
    let blocksMined = 0;

    function processQueue() {
        if (queue.length === 0 || blocksMined >= CONFIG.maxBlocks) {
            // 结束，更新工具耐久
            if (toolDurability) {
                // 将耐久减少的数量 = blocksMined (每个方块减少1点耐久，实际可根据需要调整)
                toolDurarability.damage = toolDurability.damage + blocksMined;
                // 如果耐久耗尽，自动破坏工具（游戏会自动处理，但我们需要更新物品）
                // 需要重新设置物品到玩家手上
                if (toolDurability.damage >= toolDurability.maxDurability) {
                    // 工具损坏，清空该槽位
                    const inv = player.getComponent("inventory").container;
                    inv.setItem(slot, undefined);
                } else {
                    // 更新物品数据
                    const updatedTool = toolItem.clone();
                    // 设置耐久组件（目前 API 中可能需要直接操作组件，但 setItem 会保留组件）
                    // 简单起见，我们直接设置物品的耐久属性（如果支持）
                    // 由于 API 限制，可能需要先移除再添加组件，这里简化处理：
                    // 我们假设工具耐久组件会自动同步，但为了保险，重新设置物品
                    inv.setItem(slot, updatedTool);
                }
            }
            return;
        }

        const currentLoc = queue.shift();
        const block = dimension.getBlock(currentLoc);
        if (!block || block.typeId !== blockType) {
            // 方块不存在或类型改变（可能被其他玩家破坏），跳过
            system.run(processQueue);
            return;
        }

        // 破坏方块
        block.break();  // 这会触发方块破坏事件，产生掉落物和音效
        blocksMined++;

        // 检查相邻6个方向
        const directions = [{x: 1, y: 0, z: 0}, {x: -1, y: 0, z: 0}, {x: 0, y: 1, z: 0}, {x: 0, y: -1, z: 0}, {
            x: 0, y: 0, z: 1
        }, {x: 0, y: 0, z: -1}];
        for (const dir of directions) {
            const neighborLoc = {
                x: currentLoc.x + dir.x, y: currentLoc.y + dir.y, z: currentLoc.z + dir.z
            };
            const key = `${neighborLoc.x},${neighborLoc.y},${neighborLoc.z}`;
            if (visited.has(key)) continue;

            const neighborBlock = dimension.getBlock(neighborLoc);
            if (neighborBlock && neighborBlock.typeId === blockType) {
                visited.add(key);
                queue.push(neighborLoc);
            }
        }

        // 继续下一帧处理
        system.run(processQueue);
    }

    // 启动队列处理
    system.run(processQueue);
}