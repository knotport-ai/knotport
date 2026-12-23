# Toolchain for the Linux desktop packages. Ubuntu 20.04 sets the floor every bundled binary must
# meet (glibc 2.31, GLIBCXX 3.4.28, CXXABI 1.3.12); see verify-linux-glibc-floor.cjs.
FROM ubuntu:20.04
RUN sed -i -E \
    -e 's#http://(archive|security)\.ubuntu\.com/ubuntu#http://mirrors.mit.edu/ubuntu#g' \
    /etc/apt/sources.list \
    && printf 'Acquire::Retries "2";\nAcquire::http::Timeout "15";\n' > /etc/apt/apt.conf.d/99-knotport-mirror \
    && apt-get update \
    && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
    binutils build-essential ca-certificates curl dbus-x11 desktop-file-utils fakeroot file \
    g++-10 gcc-10 git libasound2 libatk-bridge2.0-0 libatk1.0-0 libatspi2.0-0 libcups2 libdrm2 \
    libgbm1 libgtk-3-0 libnotify4 libnss3 libsecret-1-0 libxss1 libxtst6 musl-tools pkg-config \
    python3 rpm unzip xauth xvfb xz-utils zip \
    # Electron addons need C++20. GCC 10 still links Ubuntu 20.04's libstdc++.
    && update-alternatives --install /usr/bin/gcc gcc /usr/bin/gcc-10 100 \
    --slave /usr/bin/g++ g++ /usr/bin/g++-10 \
    && rm -rf /var/lib/apt/lists/*

# Must match NODE_RUNTIME_PIN and packageManager; linux-package-layout.test.mjs checks both.
ARG NODE_VERSION=24.22.3
ARG NODE_SHA256=061ec3e3062115705b56b51fa9cc330ab50d34b6969387d4e4b1a50c6809acc2
ARG PNPM_VERSION=12.18.0
RUN curl -fsSL "https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-linux-x64.tar.gz" -o /tmp/node.tar.gz \
    && echo "${NODE_SHA256}  /tmp/node.tar.gz" | sha256sum -c - \
    && tar -xzf /tmp/node.tar.gz -C /usr/local --strip-components=1 \
    && rm /tmp/node.tar.gz \
    && npm install --global "pnpm@${PNPM_VERSION}"

# The native helper builds start their own containers through the mounted Docker socket.
ARG DOCKER_CLI_VERSION=29.1.3
ARG DOCKER_CLI_SHA256=c019c608ba2bb009dd673f3230e4d743f36a78d36166c6c2444c05d0aa9ff0d9
RUN curl -fsSL "https://download.docker.com/linux/static/stable/x86_64/docker-${DOCKER_CLI_VERSION}.tgz" -o /tmp/docker.tgz \
    && echo "${DOCKER_CLI_SHA256}  /tmp/docker.tgz" | sha256sum -c - \
    && tar -xzf /tmp/docker.tgz -C /usr/local/bin --strip-components=1 docker/docker \
    && rm /tmp/docker.tgz

ARG RUSTUP_VERSION=1.29.4
ARG RUSTUP_SHA256=dd881cd289f588cae10e098b675fe77e2dc66cba7246a2ef2381f33a0f363c13
ARG RUST_VERSION=1.93.1
ENV RUSTUP_HOME=/opt/rustup PATH=/opt/cargo/bin:$PATH
RUN curl -fsSL "https://static.rust-lang.org/rustup/archive/${RUSTUP_VERSION}/x86_64-unknown-linux-gnu/rustup-init" -o /tmp/rustup-init \
    && echo "${RUSTUP_SHA256}  /tmp/rustup-init" | sha256sum -c - \
    && chmod +x /tmp/rustup-init \
    && CARGO_HOME=/opt/cargo /tmp/rustup-init -y --no-modify-path --profile minimal \
    --default-toolchain "${RUST_VERSION}" --target x86_64-unknown-linux-musl \
    && rm /tmp/rustup-init \
    && chmod -R a+rwX /opt/rustup
