//! 双向证书 TLS 与有界 JSON 帧；首次配对允许未知证书，后续请求固定指纹。
//! Created on 2026-10-28
//! @author: https://github.com/Linmoqian
use super::types::*;
use crate::model::{Error, Result};
use rustls::{
    client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier},
    pki_types::{CertificateDer, PrivateKeyDer, ServerName, UnixTime},
    server::danger::{ClientCertVerified, ClientCertVerifier},
    DigitallySignedStruct, SignatureScheme,
};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    io::{Read, Write},
    net::TcpStream,
    sync::Arc,
    time::Duration,
};
#[derive(Debug)]
struct Verify {
    pin: Option<String>,
}
pub(super) fn fingerprint(cert: &[u8]) -> String {
    format!("{:x}", Sha256::digest(cert))
}
fn sig(
    message: &[u8],
    cert: &CertificateDer<'_>,
    dss: &DigitallySignedStruct,
    tls13: bool,
) -> std::result::Result<HandshakeSignatureValid, rustls::Error> {
    let algorithms = rustls::crypto::ring::default_provider().signature_verification_algorithms;
    if tls13 {
        rustls::crypto::verify_tls13_signature(message, cert, dss, &algorithms)
    } else {
        rustls::crypto::verify_tls12_signature(message, cert, dss, &algorithms)
    }
}
impl ServerCertVerifier for Verify {
    fn verify_server_cert(
        &self,
        cert: &CertificateDer<'_>,
        _: &[CertificateDer<'_>],
        _: &ServerName<'_>,
        _: &[u8],
        _: UnixTime,
    ) -> std::result::Result<ServerCertVerified, rustls::Error> {
        if self
            .pin
            .as_ref()
            .is_some_and(|p| p != &fingerprint(cert.as_ref()))
        {
            return Err(rustls::Error::General("peer identity changed".into()));
        }
        Ok(ServerCertVerified::assertion())
    }
    fn verify_tls12_signature(
        &self,
        m: &[u8],
        c: &CertificateDer<'_>,
        d: &DigitallySignedStruct,
    ) -> std::result::Result<HandshakeSignatureValid, rustls::Error> {
        sig(m, c, d, false)
    }
    fn verify_tls13_signature(
        &self,
        m: &[u8],
        c: &CertificateDer<'_>,
        d: &DigitallySignedStruct,
    ) -> std::result::Result<HandshakeSignatureValid, rustls::Error> {
        sig(m, c, d, true)
    }
    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        rustls::crypto::ring::default_provider()
            .signature_verification_algorithms
            .supported_schemes()
    }
}
impl ClientCertVerifier for Verify {
    fn root_hint_subjects(&self) -> &[rustls::DistinguishedName] {
        &[]
    }
    fn verify_client_cert(
        &self,
        _: &CertificateDer<'_>,
        _: &[CertificateDer<'_>],
        _: UnixTime,
    ) -> std::result::Result<ClientCertVerified, rustls::Error> {
        Ok(ClientCertVerified::assertion())
    }
    fn verify_tls12_signature(
        &self,
        m: &[u8],
        c: &CertificateDer<'_>,
        d: &DigitallySignedStruct,
    ) -> std::result::Result<HandshakeSignatureValid, rustls::Error> {
        sig(m, c, d, false)
    }
    fn verify_tls13_signature(
        &self,
        m: &[u8],
        c: &CertificateDer<'_>,
        d: &DigitallySignedStruct,
    ) -> std::result::Result<HandshakeSignatureValid, rustls::Error> {
        sig(m, c, d, true)
    }
    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        rustls::crypto::ring::default_provider()
            .signature_verification_algorithms
            .supported_schemes()
    }
}
#[derive(Clone)]
pub(super) struct Credentials {
    pub cert: Vec<u8>,
    pub key: Vec<u8>,
}
impl Credentials {
    fn key(&self) -> Result<PrivateKeyDer<'static>> {
        PrivateKeyDer::try_from(self.key.clone()).map_err(Error::storage)
    }
    pub fn server(&self) -> Result<Arc<rustls::ServerConfig>> {
        let builder = rustls::ServerConfig::builder_with_provider(Arc::new(
            rustls::crypto::ring::default_provider(),
        ))
        .with_safe_default_protocol_versions()
        .map_err(Error::storage)?;
        Ok(Arc::new(
            builder
                .with_client_cert_verifier(Arc::new(Verify { pin: None }))
                .with_single_cert(vec![CertificateDer::from(self.cert.clone())], self.key()?)
                .map_err(Error::storage)?,
        ))
    }
    pub fn call(
        &self,
        address: &str,
        pin: Option<String>,
        body: &Value,
    ) -> Result<(String, Value)> {
        let socket: std::net::SocketAddr = endpoint(address)?.parse().map_err(|_| input())?;
        let tcp = TcpStream::connect_timeout(&socket, Duration::from_secs(2)).map_err(network)?;
        deadlines(&tcp)?;
        let builder = rustls::ClientConfig::builder_with_provider(Arc::new(
            rustls::crypto::ring::default_provider(),
        ))
        .with_safe_default_protocol_versions()
        .map_err(Error::storage)?;
        let config = builder
            .dangerous()
            .with_custom_certificate_verifier(Arc::new(Verify { pin }))
            .with_client_auth_cert(vec![CertificateDer::from(self.cert.clone())], self.key()?)
            .map_err(Error::storage)?;
        let conn = rustls::ClientConnection::new(
            Arc::new(config),
            ServerName::try_from("yunfeng.local").map_err(Error::storage)?,
        )
        .map_err(network)?;
        let mut stream = rustls::StreamOwned::new(conn, DeadlineSocket::new(tcp));
        write(&mut stream, body)?;
        let value = read(&mut stream)?;
        let cert = stream
            .conn
            .peer_certificates()
            .and_then(|c| c.first())
            .ok_or_else(denied)?;
        if value.get("error").is_some() {
            return Err(match value["error"]["code"].as_str() {
                Some("NODE_TEAM_ROOT") => {
                    Error::new("NODE_TEAM_ROOT", "请先与团队创建电脑配对，以验证团队来源")
                }
                Some("NODE_TEAM_CONFLICT") => Error::new(
                    "NODE_TEAM_CONFLICT",
                    "两台电脑已有不同团队，请保留数据并手动选择团队后再连接",
                ),
                Some("NODE_ALREADY_TRUSTED") => Error::new(
                    "NODE_ALREADY_TRUSTED",
                    "电脑已配对，重新配对前请先撤销原信任",
                ),
                Some("NODE_FORBIDDEN" | "COLLAB_FORBIDDEN") => denied(),
                _ => Error::new(
                    "NODE_REMOTE",
                    "远程节点拒绝操作，请检查授权、团队和连接状态",
                ),
            });
        }
        Ok((fingerprint(cert.as_ref()), value))
    }
}
pub(super) fn endpoint(address: &str) -> Result<String> {
    let u = url::Url::parse(address).map_err(|_| input())?;
    if u.scheme() != "https"
        || u.path() != "/"
        || !u.username().is_empty()
        || u.password().is_some()
        || u.query().is_some()
        || u.fragment().is_some()
    {
        return Err(input());
    }
    let host = u
        .host_str()
        .ok_or_else(input)?
        .trim_matches(['[', ']'])
        .parse::<std::net::IpAddr>()
        .map_err(|_| Error::new("COLLAB_INPUT", "请输入电脑的 IPv4 或 IPv6 地址"))?;
    let port = u.port_or_known_default().ok_or_else(input)?;
    Ok(std::net::SocketAddr::new(host, port).to_string())
}
pub(super) fn deadlines(tcp: &TcpStream) -> Result<()> {
    tcp.set_read_timeout(Some(Duration::from_secs(3)))
        .map_err(network)?;
    tcp.set_write_timeout(Some(Duration::from_secs(3)))
        .map_err(network)
}
pub(super) fn read(stream: &mut impl Read) -> Result<Value> {
    let mut n = [0; 4];
    stream.read_exact(&mut n).map_err(network)?;
    let n = u32::from_be_bytes(n) as usize;
    if n > MAX_BODY {
        return Err(input());
    }
    let mut bytes = vec![0; n];
    stream.read_exact(&mut bytes).map_err(network)?;
    serde_json::from_slice(&bytes).map_err(|_| input())
}
pub(super) fn write(stream: &mut impl Write, value: &Value) -> Result<()> {
    let bytes = serde_json::to_vec(value).map_err(Error::storage)?;
    if bytes.len() > MAX_BODY {
        return Err(input());
    }
    stream
        .write_all(&(bytes.len() as u32).to_be_bytes())
        .map_err(network)?;
    stream.write_all(&bytes).map_err(network)?;
    stream.flush().map_err(network)
}

/// 每次底层 I/O 重新计算剩余时间，慢速分片不能延长总预算。
pub(super) struct DeadlineSocket {
    tcp: TcpStream,
    end: std::time::Instant,
}
impl DeadlineSocket {
    pub fn new(tcp: TcpStream) -> Self {
        Self {
            tcp,
            end: std::time::Instant::now() + Duration::from_secs(4),
        }
    }
    fn remaining(&self) -> std::io::Result<Duration> {
        self.end
            .checked_duration_since(std::time::Instant::now())
            .filter(|d| !d.is_zero())
            .ok_or_else(|| std::io::Error::new(std::io::ErrorKind::TimedOut, "TLS deadline"))
    }
}
impl Read for DeadlineSocket {
    fn read(&mut self, b: &mut [u8]) -> std::io::Result<usize> {
        self.tcp.set_read_timeout(Some(self.remaining()?))?;
        self.tcp.read(b)
    }
}
impl Write for DeadlineSocket {
    fn write(&mut self, b: &[u8]) -> std::io::Result<usize> {
        self.tcp.set_write_timeout(Some(self.remaining()?))?;
        self.tcp.write(b)
    }
    fn flush(&mut self) -> std::io::Result<()> {
        self.tcp.flush()
    }
}
