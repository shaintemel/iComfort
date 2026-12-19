-- =====================================================================
-- Giriş rollerinin parolaları
-- Parolalar depoda tutulmaz; psql bu betiği çalıştırırken ortam
-- değişkenlerinden okur. Tanımlı olmayan rol parolasız kalır ve giriş
-- yapamaz (en güvenli varsayılan).
--
-- Kullanım (PowerShell):
--   $env:ICOMFORT_PAROLA_GATEWAY = "..."     # gateway/.env PGPASSWORD ile aynı
--   $env:ICOMFORT_PAROLA_ML      = "..."     # services/grpc-server/.env ile aynı
--   psql -U postgres -d icomfort -f 19_rol_parolalari.sql
--
-- Kurulumda kurulum.sql bunu otomatik çalıştırır. Var olan bir
-- veritabanında parolayı değiştirmek için tek başına da çalıştırılabilir.
-- psql 15 ve üstü gerekir (\getenv).
-- =====================================================================

\getenv p_admin    ICOMFORT_PAROLA_ADMIN
\getenv p_operator ICOMFORT_PAROLA_OPERATOR
\getenv p_gateway  ICOMFORT_PAROLA_GATEWAY
\getenv p_ml       ICOMFORT_PAROLA_ML
\getenv p_analist  ICOMFORT_PAROLA_ANALIST

\if :{?p_admin}
    ALTER ROLE db_admin PASSWORD :'p_admin';
    \echo '   db_admin           parola atandı'
\else
    \echo '   db_admin           ICOMFORT_PAROLA_ADMIN yok, parola atanmadı'
\endif

\if :{?p_operator}
    ALTER ROLE operator_kullanici PASSWORD :'p_operator';
    \echo '   operator_kullanici parola atandı'
\else
    \echo '   operator_kullanici ICOMFORT_PAROLA_OPERATOR yok, parola atanmadı'
\endif

\if :{?p_gateway}
    ALTER ROLE gateway_app PASSWORD :'p_gateway';
    \echo '   gateway_app        parola atandı'
\else
    \echo '   gateway_app        ICOMFORT_PAROLA_GATEWAY yok, parola atanmadı (gateway bağlanamaz)'
\endif

\if :{?p_ml}
    ALTER ROLE ml_servis PASSWORD :'p_ml';
    \echo '   ml_servis          parola atandı'
\else
    \echo '   ml_servis          ICOMFORT_PAROLA_ML yok, parola atanmadı (gRPC sunucusu bağlanamaz)'
\endif

\if :{?p_analist}
    ALTER ROLE analist_kullanici PASSWORD :'p_analist';
    \echo '   analist_kullanici  parola atandı'
\else
    \echo '   analist_kullanici  ICOMFORT_PAROLA_ANALIST yok, parola atanmadı'
\endif

-- Betik değişkenleri oturumda kalmasın
\unset p_admin
\unset p_operator
\unset p_gateway
\unset p_ml
\unset p_analist
