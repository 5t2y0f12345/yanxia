"""Optional local font-subset builder. Output fonts ship with the project."""
from pathlib import Path
from fontTools.ttLib import TTCollection
from fontTools import subset
root=Path(__file__).resolve().parent.parent
text=''.join(p.read_text() for folder in ['src','server'] for p in (root/folder).rglob('*') if p.suffix in ['.vue','.js','.css'])
chars=set(text)|set(chr(i) for i in range(32,127))
for family,filename in [('Serif','NotoSerifCJK-Regular.ttc'),('Sans','NotoSansCJK-Regular.ttc')]:
    collection=TTCollection('/usr/share/fonts/opentype/noto/'+filename)
    font=next(f for f in collection.fonts if any(n.nameID==1 and ' SC' in n.toUnicode() for n in f['name'].names))
    options=subset.Options();options.flavor='woff';options.desubroutinize=True
    sub=subset.Subsetter(options=options);sub.populate(unicodes={ord(c) for c in chars});sub.subset(font)
    font.flavor='woff';font.save(root/'public'/('yanxia-'+family.lower()+'.woff'))
