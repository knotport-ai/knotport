"""Read Finder metadata using the same codecs that wrote the disk image."""

import json
import os
import sys

import Quartz
from Foundation import NSURL
from ds_store import DSStore
from mac_alias import Alias


def pixels(source, index):
    image = Quartz.CGImageSourceCreateImageAtIndex(source, index, None)
    if not image:
        raise ValueError("Cannot decode installer artwork")
    return Quartz.CGDataProviderCopyData(Quartz.CGImageGetDataProvider(image))


def read_background(path):
    source = Quartz.CGImageSourceCreateWithURL(NSURL.fileURLWithPath_(path), None)
    if not source or Quartz.CGImageSourceGetType(source) != "public.tiff":
        raise ValueError("Invalid .background.tiff")
    images = []
    assets = os.path.join(os.path.dirname(__file__), "../../../../resources/dmg")
    if Quartz.CGImageSourceGetCount(source) != 2:
        raise ValueError("Expected two resolutions in .background.tiff")
    for index, name in enumerate(("installer.png", "installer@2x.png")):
        props = Quartz.CGImageSourceCopyPropertiesAtIndex(source, index, None)
        images.append([props[key] for key in ("PixelWidth", "PixelHeight", "DPIWidth", "DPIHeight")])
        url = NSURL.fileURLWithPath_(os.path.join(assets, name))
        original = Quartz.CGImageSourceCreateWithURL(url, None)
        if not original or pixels(source, index) != pixels(original, 0):
            raise ValueError(f"Embedded background does not match {name}")
    return images


def alias_identity(alias):
    return (
        alias.volume.name,
        alias.target.kind,
        alias.target.folder_cnid,
        alias.target.cnid,
        alias.target.filename,
        alias.target.posix_path,
    )


root = os.path.realpath(sys.argv[1])
background = os.path.join(root, ".background.tiff")
with DSStore.open(os.path.join(root, ".DS_Store"), "r") as store:
    icons = store["."]["icvp"]
    alias = Alias.from_bytes(icons.pop("backgroundImageAlias"))
    # Round-trip the live file to normalize byte strings and ignore the temporary mount path.
    actual = Alias.from_bytes(Alias.for_file(background).to_bytes())
    if alias_identity(alias) != alias_identity(actual):
        raise ValueError("Finder background alias does not point to .background.tiff")
    view_type, view = store["."]["icvl"]
    if view_type != b"type":
        raise ValueError("Invalid Finder view type")
    layout = {
        "images": read_background(background),
        "icvl": view.decode("ascii"),
        "icvp": icons,
        "bwsp": store["."]["bwsp"],
        "Iloc": {name: store[name]["Iloc"] for name in ("Knotport.app", "Applications")},
    }
    print(json.dumps(layout))
