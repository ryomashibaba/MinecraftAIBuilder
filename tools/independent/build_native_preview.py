from pathlib import Path
import os,sys,shutil,subprocess
root=Path(__file__).parent
prior=Path(os.environ['LOCALAPPDATA'])/'DotIsolated/MAB-Studio-0814/package-v25/dist/MABStudio'
# Reuse known runtime bits read-only; no downloads or package installation.
deps=root/'app/education_runtime/node_modules'
if not deps.exists():shutil.copytree(prior/'_internal/app/education_runtime/node_modules',deps)
env=os.environ.copy();env['PYINSTALLER_CONFIG_DIR']=str(root/'cache')
env['PYTHONDONTWRITEBYTECODE']='1'
data=['app/engine_bridge.mjs;app','app/v11_review_compiler.mjs;app','app/gpu_viewer_assets;app/gpu_viewer_assets','app/education_runtime;app/education_runtime','app/q4_runtime;app/q4_runtime','app/q4_building_prepare.py;app','app/q4_completed.py;app']
args=[sys.executable,'-m','PyInstaller','--onedir','--windowed','--name','MABStudio','--distpath',str(root/'dist'),'--workpath',str(root/'build'),'--specpath',str(root/'spec'),'--paths',str(root),'--hidden-import','vtkmodules.vtkRenderingOpenGL2']
for x in data:
    src,dst=x.split(';');args+=['--add-data',str(root/src)+';'+dst]
args+=['app/main.py']
with (root/'build-retry.log').open('x',encoding='utf-8') as log:
    subprocess.run(args,cwd=root,env=env,stdout=log,stderr=subprocess.STDOUT,check=True,timeout=240)
bundle=root/'dist/MABStudio'
for f in ('node.exe','NODE_LICENSE.txt'):shutil.copyfile(prior/f,bundle/f)
for mod in ('app.release_audit','app.native_license'):
    subprocess.run([sys.executable,'-m',mod,str(bundle)],cwd=root,env=env,check=True,timeout=60)
print('BUILD_AND_MANIFEST_PASS',bundle,flush=True)
