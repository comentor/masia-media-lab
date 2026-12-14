# Blender headless for the lab's 3D scenes. The official Linux build of Blender, pinned by version and sha256; CPU rendering by
# default (Cycles also renders on an NVIDIA GPU when the container gets one: `render -- --gpu`). The scene scripts are not baked
# in: the CLI mounts blender/scene read-only, so editing a script does not rebuild the image.
FROM ubuntu:24.04@sha256:168a88cc61bdd95c8f871e3903d4e0a525e340c2b28a70dadd6d1503ecc7c391

ARG BLENDER_VERSION=5.2.3
ARG BLENDER_SERIES=5.2
ARG BLENDER_SHA256=78486c018b4443efe5e75ab54c290ed8c15abafd249b862c2c9ce2530a918eec

# The X11 / GL libraries are what the official build links against even in background mode; ffmpeg encodes the frames to mp4.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl xz-utils ffmpeg \
      libgl1 libegl1 libglu1-mesa libx11-6 libxext6 libxi6 libxrender1 libxfixes3 libxxf86vm1 libxkbcommon0 libsm6 libice6 libgomp1 \
 && rm -rf /var/lib/apt/lists/*

RUN curl -fsSL -o /tmp/blender.tar.xz "https://download.blender.org/release/Blender${BLENDER_SERIES}/blender-${BLENDER_VERSION}-linux-x64.tar.xz" \
 && echo "${BLENDER_SHA256}  /tmp/blender.tar.xz" | sha256sum -c - \
 && mkdir -p /opt/blender \
 && tar -xJf /tmp/blender.tar.xz -C /opt/blender --strip-components=1 \
 && rm /tmp/blender.tar.xz \
 && /opt/blender/blender --version | head -1

# The CLI runs the container as the caller's uid on Linux (so the frames belong to them); HOME must be writable for any uid.
ENV PATH=/opt/blender:$PATH HOME=/tmp
WORKDIR /work
