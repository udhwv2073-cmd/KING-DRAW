"""Step 2: train the sketch classifier and export int8 weights.

python tools/2-train.py <classes.txt> <raster dir> <out.json> [epochs]
"""
import base64
import json
import sys
import time

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

classes = [c.strip() for c in open(sys.argv[1], encoding="utf8") if c.strip()]
raster, out = sys.argv[2], sys.argv[3]
epochs = int(sys.argv[4]) if len(sys.argv) > 4 else 4
torch.manual_seed(1)
torch.set_num_threads(3)  # leave a core for the machine

VAL, TARGETS, TRAIN = 400, 20, 1500  # the first 20 classes are the drawing challenges
x = np.stack([np.fromfile(f"{raster}/{c}.bin", np.uint8).reshape(-1, 32, 32)[-VAL - TRAIN :] for c in range(len(classes))])
xt = torch.from_numpy(x[:, :-VAL].reshape(-1, 1, 32, 32).copy())
xv = torch.from_numpy(x[:, -VAL:].reshape(-1, 1, 32, 32).copy())
yt = torch.arange(len(classes)).repeat_interleave(x.shape[1] - VAL)
yv = torch.arange(len(classes)).repeat_interleave(VAL)
NOISE = len(classes)  # extra class: random scribbles, so noise is recognised as noise


def scribbles(n):
    z = F.interpolate(torch.randn(n, 1, 11, 11), size=32, mode="bicubic") + 0.5 * torch.randn(n, 1, 32, 32)
    z = F.avg_pool2d(z, 3, 1, 1)
    return ((z > torch.rand(n, 1, 1, 1) * 0.9 - 0.4).float() * 255).byte()


xt = torch.cat([xt, scribbles(TRAIN)])
yt = torch.cat([yt, torch.full((TRAIN,), NOISE)])


class Net(nn.Module):
    def __init__(self):
        super().__init__()
        self.c1, self.c2, self.c3 = nn.Conv2d(1, 8, 3, padding=1), nn.Conv2d(8, 24, 3, padding=1), nn.Conv2d(24, 48, 3, padding=1)
        self.f1, self.f2 = nn.Linear(48 * 16, 96), nn.Linear(96, NOISE + 1)
        self.drop = nn.Dropout(0.15)

    def forward(self, v):
        for c in (self.c1, self.c2, self.c3):
            v = F.relu(F.max_pool2d(c(v), 2))
        return self.f2(self.drop(F.relu(self.f1(self.drop(v.flatten(1))))))


net = Net()
BS = 128
steps = len(xt) // BS
opt = torch.optim.AdamW(net.parameters(), 3e-3, weight_decay=1e-3)
sched = torch.optim.lr_scheduler.OneCycleLR(opt, 6e-3, total_steps=epochs * steps)


def accuracy():
    net.eval()
    with torch.no_grad():
        p = torch.cat([net(b.float() / 255).argmax(1) for b in xv.split(256)])
    net.train()
    ok = (p == yv).float()
    return round(ok.mean().item(), 4), round(ok[: TARGETS * VAL].mean().item(), 4)


for ep in range(epochs):
    t0 = time.time()
    for i, idx in enumerate(torch.randperm(len(xt))[: steps * BS].split(BS)):
        loss = F.cross_entropy(net(xt[idx].float() / 255), yt[idx], label_smoothing=0.05)
        opt.zero_grad(set_to_none=True)
        loss.backward()
        opt.step()
        sched.step()
        if i % 100 == 0:
            print(f"  step {i}/{steps} loss {loss.item():.2f} {time.time() - t0:.0f}s", flush=True)
    print(f"epoch {ep + 1} loss {loss.item():.3f} val(all, targets) {accuracy()} {time.time() - t0:.0f}s", flush=True)

tensors, blob = [], b""
with torch.no_grad():
    for layer in (net.c1, net.c2, net.c3, net.f1, net.f2):
        for p in (layer.weight, layer.bias):
            scale = p.abs().max().item() / 127
            q = (p / scale).round().clamp(-127, 127)
            p.copy_(q * scale)
            tensors.append([p.numel(), scale])
            blob += q.to(torch.int8).numpy().tobytes()
print("int8 val(all, targets)", accuracy(), len(blob), "bytes")
json.dump({"classes": classes, "tensors": tensors, "weights": base64.b64encode(blob).decode()}, open(out, "w"))
