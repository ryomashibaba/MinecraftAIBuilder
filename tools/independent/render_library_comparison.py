from pathlib import Path
from PIL import Image,ImageDraw
import json
root=Path(__file__).parent
names=['baseline','canopy','civic']
w,h=410,300
im=Image.new('RGB',(w*3,h*3),'#f4f4f1');draw=ImageDraw.Draw(im)
palette=[(157,161,159),(208,215,214),(101,125,135),(121,187,195),(164,112,77),(246,198,115),(146,129,167)]
faces=[((0,1,0),((0,1,0),(1,1,0),(1,1,1),(0,1,1)),1.08),((-1,0,0),((0,0,0),(0,1,0),(0,1,1),(0,0,1)),.78),((0,0,-1),((0,0,0),(0,1,0),(1,1,0),(1,0,0)),.93)]
for i,name in enumerate(names):
    rows=json.loads((root/name/'voxels.json').read_bytes())
    for j,(rev,cut,label) in enumerate([(False,False,'Street end'),(True,False,'Lookout end'),(False,True,'Cross section (z=17)')]):
        x0,y0=i*w,j*h
        draw.rectangle((x0+5,y0+5,x0+w-5,y0+h-5),fill='#e5edeb')
        draw.text((x0+15,y0+15),name+' | '+label,fill='#18292d')
        grid={}
        for x,y,z,m,*_ in rows:
            if cut and z<17:continue
            if rev:x,z=31-x,31-z
            grid[x,y,z]=m
        scale=5.9
        def project(x,y,z):return x0+w/2+(x-z)*scale,y0+263-(x+z)*scale*.4-y*scale
        for (x,y,z),m in sorted(grid.items(),key=lambda a:(-a[0][0]-a[0][2]+a[0][1],a[0])):
            for (dx,dy,dz),points,shade in faces:
                if (x+dx,y+dy,z+dz) in grid:continue
                c=tuple(min(255,round(k*shade)) for k in palette[m])
                draw.polygon([project(x+a,y+b,z+c) for a,b,c in points],fill=c)
im.save(root/'library-civic-comparison.png')
