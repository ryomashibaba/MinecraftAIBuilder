from pathlib import Path
import shutil,json,hashlib,re
r=Path(__file__).parent
old=r/'chat_massing_v4_20261206'
p=r/'chat_palette_v4_20261206'
p.mkdir(exist_ok=False)
shutil.copytree(old/'candidate',p/'candidate',ignore=shutil.ignore_patterns('__pycache__','studio-reviewed-v1-qwen4'))
for n in ['approach.test.mjs','wall-preference.test.mjs','relation.test.mjs','massing.test.mjs','raised-home-wire.json','daylight-fixture.json','massing-draft.schema.json','massing-draft-prompt.json']:
 shutil.copy2(old/n,p/n)
shutil.copytree(old/'graph-aperture-2214',p/'graph-aperture-2214')
fixed=Path(r'C:\Users\ryoma\AppData\Local\DotIsolated\MAB-Studio-0814\product-journey-v25\compiler\source\ai\b143-building-dsl.mjs')
assert hashlib.sha256(fixed.read_bytes()).hexdigest()=='477c4306689d9fa62e91cefb30fa2ca877e934479f824585c5f71c7fdb56455d'
# Keep the original seven IDs and their existing runtime colors / mappings.
rows=[
('stone','stone','#9ba4a7'),('concrete','white_concrete','#e1d8ce'),('metal','iron_block','#718391'),('glass','glass','#6dcce2'),('wood','oak_planks','#b78b5b'),('glow','glowstone','#ffe18b'),('accent','orange_concrete','#e88777'),
('cobblestone','cobblestone','#777b7d'),('stone_bricks','stone_bricks','#93918c'),('mossy_stone_bricks','mossy_stone_bricks','#74816a'),('smooth_stone','smooth_stone','#b1b0ac'),('granite','granite','#ad796a'),('diorite','diorite','#d0cec5'),('andesite','andesite','#818286'),('deepslate','deepslate','#53535a'),('deepslate_bricks','deepslate_bricks','#414149'),('sandstone','sandstone','#d5c18a'),('red_sandstone','red_sandstone','#b96937'),('bricks','brick_block','#a7513d'),('quartz','quartz_block','#ece7df'),
('spruce','spruce_planks','#765333'),('birch','birch_planks','#d6c48c'),('jungle','jungle_planks','#ac8153'),('acacia','acacia_planks','#b86d45'),('dark_oak','dark_oak_planks','#4a3525'),('oak_log','oak_log','#756044'),('spruce_log','spruce_log','#5b4935'),
('black_concrete','black_concrete','#26282b'),('gray_concrete','gray_concrete','#565a60'),('light_gray_concrete','light_gray_concrete','#9a9a96'),('red_concrete','red_concrete','#a72e30'),('blue_concrete','blue_concrete','#3556a0'),('green_concrete','green_concrete','#526c32'),('yellow_concrete','yellow_concrete','#edc742'),('terracotta','hardened_clay','#a47760'),
('dirt','dirt','#79573b'),('grass','grass_block','#72934a'),('sand','sand','#ded09a'),('gravel','gravel','#8c898a'),('oak_leaves','oak_leaves','#517c38'),('snow','snow','#f5f8fa'),('sea_lantern','sea_lantern','#bce6d7')]
catalog=[dict(id=i,block='minecraft:'+b,color=c,educationStatus='legacy_mapping' if n<7 else 'candidate_unverified') for n,(i,b,c) in enumerate(rows)]
(p/'materials.json').write_text(json.dumps(catalog,indent=2),encoding='utf8')
ids=[v['id'] for v in catalog]; literal=json.dumps(ids,separators=(',',':'))
(p/'candidate/materials.mjs').write_text('export const MATERIALS=Object.freeze('+literal+');\n',encoding='utf8')
engine=fixed.read_text(encoding='utf8')
assert engine.count("['stone','concrete','metal','glass','wood','glow','accent']")==1
engine=engine.replace("['stone','concrete','metal','glass','wood','glow','accent']",literal)
(p/'palette-engine.mjs').write_text(engine,encoding='utf8')
sha=hashlib.sha256((p/'palette-engine.mjs').read_bytes()).hexdigest()
for n in ['compact-decode.mjs','cross-surface.mjs','explicit-spaces.mjs','landform.mjs','massing.mjs','protected-rooms.mjs','reserved-route.mjs','section-sweeps.mjs','wall-insert.mjs','banked-section.mjs']:
 f=p/'candidate'/n;s=f.read_text(encoding='utf8')
 for a in ["['stone','concrete','metal','glass','wood','glow','accent']","['stone','wood','concrete','metal','glass','glow','accent']"]:
  s=s.replace(a,'MATERIALS')
 if 'MATERIALS' in s:s="import {MATERIALS} from './materials.mjs';\n"+s
 f.write_text(s,encoding='utf8')
f=p/'candidate/review.mjs';s=f.read_text(encoding='utf8')
s=s.replace("const fixed=process.env.Q4_FIXED_B143;","const fixed=process.env.Q4_PALETTE_ENGINE||process.env.Q4_FIXED_B143;")
s=s.replace("),'477c4306689d9fa62e91cefb30fa2ca877e934479f824585c5f71c7fdb56455d');",") ,process.env.Q4_PALETTE_ENGINE?'"+sha+"':'477c4306689d9fa62e91cefb30fa2ca877e934479f824585c5f71c7fdb56455d');")
assert sha in s
f.write_text(s,encoding='utf8')
def extend(x):
 if isinstance(x,dict):
  if isinstance(x.get('enum'),list) and set(x['enum'])==set(ids[:7]):x['enum']=ids
  for y in x.values():extend(y)
 elif isinstance(x,list):
  for y in x:extend(y)
schema=json.loads((p/'massing-draft.schema.json').read_text(encoding='utf8'));extend(schema)
schema['properties']['detailsPlacement']={'const':'adaptive'}
(p/'palette-draft.schema.json').write_text(json.dumps(schema,indent=2),encoding='utf8')
q=json.loads((p/'massing-draft-prompt.json').read_text(encoding='utf8'))
q['system']+='\nPalette IDs: '+', '.join(ids)+'. Use actual distinct materials for visible design roles. Optional detailsPlacement="adaptive" permits moving furniture horizontally inside its declared room, retaining exact dimensions and material, only to protect access and support.'
(p/'palette-draft-prompt.json').write_text(json.dumps(q,ensure_ascii=False,indent=2),encoding='utf8')
print('PALETTE',len(ids),'FORK_SHA',sha)
