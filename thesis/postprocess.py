"""Finishes the generated .docx in place.  Usage: postprocess.py thesis.docx [thesis.pdf]

1. Function names in equations (min, max, TV, sim, trend, score, ln) are set upright, as
   mathematical convention wants; docx cannot express that, so it is added here.
2. With a PDF rendering: each contents entry's page number is written into its PAGEREF
   field's cached result, from the page where the heading appears. Word refreshes the
   fields anyway; this makes the numbers right where cached results are shown (LibreOffice)."""
import re, subprocess, sys, zipfile, shutil, os

docx, pdf = sys.argv[1], (sys.argv[2] if len(sys.argv) > 2 else None)
with zipfile.ZipFile(docx) as z:
    files = {n: z.read(n) for n in z.namelist()}
xml = files['word/document.xml'].decode()

xml = re.sub(r'<m:fName>.*?</m:fName>', lambda m: m.group(0).replace('<m:r><m:t>', '<m:r><m:rPr><m:sty m:val="p"/></m:rPr><m:t>'), xml, flags=re.S)

def save():
    files['word/document.xml'] = xml.encode()
    tmp = docx + '.tmp'
    with zipfile.ZipFile(tmp, 'w', zipfile.ZIP_DEFLATED) as z:
        for name, data in files.items(): z.writestr(name, data)
    os.replace(tmp, docx)

if pdf is None:
    save(); sys.exit(0)

# Headings in document order, each with its bookmark name.
headings = []
for p in re.findall(r'<w:p>(?:(?!</w:p>).)*?<w:pStyle w:val="Heading[12]"/>.*?</w:p>', xml, re.S):
    mark = re.search(r'<w:bookmarkStart w:name="(_Toc\d+)"', p)
    text = ''.join(re.findall(r'<w:t(?: [^>]*)?>([^<]*)</w:t>', p))
    if mark: headings.append((mark.group(1), text))

pages = subprocess.run(['pdftotext', '-layout', pdf, '-'], capture_output=True, text=True, check=True).stdout.split('\f')
norm = lambda s: re.sub(r'\s+', '', s)
flat = [norm(p) for p in pages]
contents_page = next(i for i, p in enumerate(flat) if norm('Բովանդակություն') in p)
# The contents may run over several pages: they are the pages full of dot leaders.
last_contents = max(i for i in range(contents_page, min(contents_page + 4, len(pages))) if i == contents_page or '.......' in pages[i])

found, start = {}, last_contents + 1
for mark, text in headings:
    key = norm(text)[:24]
    page = next(i for i in range(start, len(flat)) if key in flat[i])
    found[mark], start = page + 1, page
for mark, page in found.items():
    pattern = f'(PAGEREF {mark} \\\\h</w:instrText><w:fldChar w:fldCharType="separate"/>)(<w:fldChar w:fldCharType="end"/></w:r>)'
    xml, n = re.subn(pattern, lambda m: f'{m.group(1)}</w:r><w:r><w:t>{page}</w:t></w:r><w:r>{m.group(2)}', xml)
    assert n == 1, mark
save()
print(' '.join(f'{t[:18]}…={found[m]}' for m, t in headings))
