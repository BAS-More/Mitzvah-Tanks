import argparse
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

parser = argparse.ArgumentParser(description='Combine the five dashboard previews into a labelled review sheet.')
parser.add_argument('output', type=Path, help='Destination PNG path')
output = parser.parse_args().output
base = Path(__file__).resolve().parent
width, height = 2320, 2790
image = Image.new('RGB', (width, height), '#edf2f9')
draw = ImageDraw.Draw(image)
font_dir = Path('/usr/share/fonts/truetype/dejavu')
def font(size, bold=False):
    return ImageFont.truetype(str(font_dir / ('DejaVuSans-Bold.ttf' if bold else 'DejaVuSans.ttf')), size)

draw.rectangle((0,0,width,184),fill='#132744')
draw.text((48,32),'Mitzvah Tank Melbourne', font=font(27,True), fill='#acc5ec')
draw.text((48,77),'Organiser dashboard options', font=font(57,True), fill='#fff')
draw.text((2110,90),'DEMO',font=font(29,True),fill='#d1e1f7')

options = [
    ('01-organiser-overview', 'Organiser Overview', 'Tank assignments and alerts side by side'),
    ('02-map-and-dispatch', 'Map & Dispatch', 'Rostered locations with an alert queue'),
    ('03-fleet-board', 'Fleet Board', 'One card per tank, with drivers and shifts'),
    ('04-shift-timeline', 'Shift Timeline', 'See shift coverage and the next key handover'),
    ('05-evening-operations', 'Evening Operations', 'Dark navy, with a dispatch table and alert rail'),
]
card_w, card_h = 1090, 835
for index, (slug, title, caption) in enumerate(options):
    row, col = divmod(index,2)
    x = [48,1182][col] if index < 4 else (width-card_w)//2
    y = 210 + row * 851
    draw.rounded_rectangle((x, y, x + card_w, y + card_h), radius=19, fill='white', outline='#c7d5e7', width=2)
    draw.rounded_rectangle((x+20, y+19, x+75, y+73), radius=12, fill='#214fbb')
    draw.text((x+48,y+46),str(index+1),anchor='mm',font=font(30,True),fill='white')
    draw.text((x+93,y+16),title,font=font(35,True),fill='#142741')
    draw.text((x+93,y+61),caption,font=font(24),fill='#465a73')
    thumb = Image.open(base/f'{slug}.png').convert('RGB')
    thumb = thumb.resize((1050, 722), Image.Resampling.LANCZOS)
    image.paste(thumb,(x+20,y+96))
    draw.rectangle((x+20,y+96,x+1069,y+817),outline='#c7d5e7',width=1)
image.save(output,optimize=True)
print(output, output.stat().st_size)
