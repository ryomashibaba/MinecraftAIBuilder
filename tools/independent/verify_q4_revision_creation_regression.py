from pathlib import Path
import os,sys,subprocess
root=Path(__file__).parent
previous=root.parent/'chat_q4_mixed_20261206'
for kind in ('housing','terrain'):
    source=(previous/(kind+'-gui-test.py')).read_text(encoding='utf-8-sig')
    p=root/(kind+'-gui-regression.py')
    p.write_text(source,encoding='utf-8')
    subprocess.run([sys.executable,str(p)],check=True,timeout=90)
print('CREATION_GUI_REGRESSION_PASS')
