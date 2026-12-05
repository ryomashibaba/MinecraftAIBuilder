from pathlib import Path
import os,sys,json,time,tkinter as tk,hashlib
from app import core
from app.native_viewer import NativeVoxelPreview
from app.native_selfcheck import _image_signature
from PIL import Image
root=Path(__file__).parent;base=root.parent
engine=Path(os.environ['LOCALAPPDATA'])/'DotIsolated/MAB-Studio-0814/product-journey-v25/compiler'
assert hashlib.sha256((engine/core.ENGINE_FILE).read_bytes()).hexdigest()=='477c4306689d9fa62e91cefb30fa2ca877e934479f824585c5f71c7fdb56455d'
fixtures={'library':base/'chat_library_quality_20261205/civic/source.json','valley':base/'chat_terrain_quality_20261205/refined/source.json','courtyard':base/'chat_q4_mixed_20261206/courtyard-review/reviewed-source.json'}
ui=tk.Tk();ui.geometry('780x600+-2100+-2100');v=NativeVoxelPreview(ui);v.pack(fill='both',expand=True);ui.update()
rows=[]
try:
    for name,path in fixtures.items():
        scene=core.run_bridge(engine,json.loads(path.read_bytes()))
        start=time.monotonic();v.show(scene);v.draw()
        initial=round(1000*(time.monotonic()-start),1)
        assert v._visible_count==scene['stats']['voxels'] and min(v._rendered_size)>=100
        signatures={}
        for direction in ('斜め','正面','右側','上面'):
            v.set_view(direction);v.draw();signatures[direction]=_image_signature(v)
        assert len(set(signatures.values()))>=3
        v.set_view('斜め');v.draw()
        full=_image_signature(v)
        w,h=v._rendered_size
        arr=v._vtk['vtk_to_numpy'](v._capture.GetOutput().GetPointData().GetScalars()).reshape(h,w,3)
        Image.fromarray(arr,'RGB').transpose(Image.Transpose.FLIP_TOP_BOTTOM).save(root/(name+'-native.png'))
        v.set_cut_level(4);v.draw()
        cut_count=sum(c[1]<=4 for c in scene['primitives'])
        assert v._visible_count==cut_count and _image_signature(v)!=full
        v.set_cut_level(None);v.draw();assert v._visible_count==scene['stats']['voxels']
        render_window=v._render_window if hasattr(v,'_render_window') else None
        capabilities=render_window.ReportCapabilities() if render_window is not None else ''
        if not capabilities:
            for k,val in vars(v).items():
                if hasattr(val,'ReportCapabilities'):
                    capabilities=val.ReportCapabilities();break
        renderer=[line.strip() for line in capabilities.splitlines() if 'renderer string' in line.lower() or 'vendor string' in line.lower()]
        row={'name':name,'voxels':scene['stats']['voxels'],'geometrySha256':scene['geometrySha256'],'initialMs':initial,'framebuffer':[w,h],'distinctViews':len(set(signatures.values())),'cutCells':cut_count,'restored':True,'renderer':renderer}
        print(json.dumps(row,ensure_ascii=True),flush=True);rows.append(row)
finally:v.destroy();ui.destroy()
(root/'native-scenes.json').write_text(json.dumps(rows,indent=2),encoding='utf-8')
