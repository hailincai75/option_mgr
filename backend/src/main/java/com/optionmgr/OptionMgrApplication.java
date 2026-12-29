package com.optionmgr;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;

@SpringBootApplication
public class OptionMgrApplication {

    /** H2 reads this once, when its first class loads. */
    static final String H2_BIND_ADDRESS = "h2.bindAddress";
    static final String LOOPBACK = "127.0.0.1";

    public static void main(String[] args) {
        bindDatabasePortToLoopback();
        SpringApplication.run(OptionMgrApplication.class, args);
    }

    /**
     * The application has no login, so nothing it opens may be reachable from the network. {@code server.address}
     * covers the HTTP port; this covers the port H2 opens for {@code AUTO_SERVER=TRUE}. An explicit -D value wins.
     */
    static void bindDatabasePortToLoopback() {
        if (System.getProperty(H2_BIND_ADDRESS) == null) {
            System.setProperty(H2_BIND_ADDRESS, LOOPBACK);
        }
    }
}
