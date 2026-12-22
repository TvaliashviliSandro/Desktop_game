# wizards.glb

The pilgrims' bodies. Built by `scripts/build-wizards.mjs` from the **KayKit Adventurers Character Pack 1.0**
by Kay Lousberg (www.kaylousberg.com), licensed **CC0 1.0** (public domain; see `LICENSE-KayKit.txt`, copied
unchanged from the pack).

- Source: https://github.com/KayKit-Game-Assets/KayKit-Character-Pack-Adventures-1.0
  (`addons/kaykit_character_pack_adventures/Characters/gltf/`: Mage.glb, Rogue_Hooded.glb, Barbarian.glb;
  downloaded from https://codeload.github.com/KayKit-Game-Assets/KayKit-Character-Pack-Adventures-1.0/zip/refs/heads/main)
- Used: the Mage rig + body, hat, cape, staff and 13 of its animation clips; the Rogue's hooded head and cape;
  the Barbarian's bearded head. The palette texture is baked into vertex colours (with a recolour region code
  in the alpha channel), then the file is compressed with gltfpack (meshopt).
- Lanterns, walking sticks, the lantern pole, the wanderer's pack, the child's cap and the robe skirts are
  procedural (src/pilgrims/model/WizardModel.ts).
