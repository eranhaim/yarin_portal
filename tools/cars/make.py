"""Runs the steps for one car: python make.py <id> [--views front34,side] [--small] [--clay] [--pack] [--lod] [--only]

Measures the car (shape.py), builds it in Blender (build.py) and, with --views, renders test pictures; with --pack it
also writes the app's GLB, and with --lod the light copy for the traffic (--only: no new build, only these two). The folder with the traced blueprints, the builds and the renders is
CARS_HOME (default: ~/tools/yarin-cars); Blender is BLENDER (default: the newest one under ~/tools/blender).
"""
import os
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).parent
HOME = Path(os.environ.get('CARS_HOME', Path.home() / 'tools' / 'yarin-cars'))


def blender():
    if os.environ.get('BLENDER'):
        return os.environ['BLENDER']
    found = sorted((Path.home() / 'tools' / 'blender').glob('*/blender.exe')) or sorted((Path.home() / 'tools' / 'blender').glob('*/blender'))
    found = [f for f in found if f.is_file()]
    return str(found[-1]) if found else 'blender'


def main():
    car = sys.argv[1]
    args = sys.argv[2:]
    measures = HOME / 'build' / f'{car}.car.json'
    glb = HOME / 'build' / f'{car}.glb'
    if '--only' not in args:
        subprocess.run([sys.executable, str(HERE / 'shape.py'), str(HERE / 'specs' / f'{car}.json'), str(HOME / 'work'), str(measures)], check=True)
        cmd = [blender(), '-b', '-P', str(HERE / 'build.py'), '--', str(measures), str(glb)]
        if '--views' in args:
            out = HOME / 'renders' / ('clay' if '--clay' in args else '')
            cmd += ['--render', str(out), '--views', args[args.index('--views') + 1]]
        cmd += [a for a in ('--small', '--clay', '--nopatch', '--debug', '--nosmooth', '--norecess') if a in args]
        done = subprocess.run(cmd, capture_output=True, text=True, errors='replace')
        for line in (done.stdout + done.stderr).splitlines():
            if any(k in line for k in (' 0 faces', 'built', 'Error', 'Traceback', 'debug', 'File "')) or line.startswith(('  File', 'Exception')):
                print(line)
        if done.returncode:
            sys.exit(done.returncode)
    public = HERE.parent.parent / 'client' / 'public' / 'car'
    if '--pack' in args:
        subprocess.run(['node', str(HERE / 'pack.mjs'), str(glb), str(public / f'{car}.glb')], check=True)
    if '--lod' in args:  # the light copy for the street's traffic
        light = HOME / 'build' / f'{car}-lod.glb'
        done = subprocess.run([blender(), '-b', '-P', str(HERE / 'lod.py'), '--', str(glb), str(light)], capture_output=True, text=True, errors='replace')
        print('\n'.join(line for line in (done.stdout + done.stderr).splitlines() if line.startswith(('lod', 'Traceback', '  File')) or 'Error' in line))
        subprocess.run(['node', str(HERE / 'pack.mjs'), str(light), str(public / f'{car}-lod.glb'), '--layers'], check=True)


if __name__ == '__main__':
    main()
